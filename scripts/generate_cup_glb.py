#!/usr/bin/env python3
"""Prepare cup.glb for Dracos 3D preview.

The shipped asset (app/src/main/assets/models/cup.glb) is a Blender-authored mug:
hollow body, handle, and UVs laid out for 1024x1024 design textures.

Default workflow
----------------
Normalize the bundled cup.glb for the app (material name, white base color, checks):

    python scripts/generate_cup_glb.py

After re-exporting from Blender, process a source file into the asset:

    python scripts/generate_cup_glb.py --source path/to/blender_export.glb

Development fallback (simple procedural mug, not the production mesh):

    python scripts/generate_cup_glb.py --procedural

Blender export checklist
------------------------
- Format: glTF 2.0 Binary (.glb)
- Apply transforms, Y-up
- UV unwrap printable area into the island documented in PRINT_UV_* below
- Material index 0 with PBR metallic-roughness (baseColorFactor is overwritten here)
- Design textures: 1024 x 1024 px PNG/JPEG (sRGB)
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

import numpy as np
import trimesh
from pygltflib import GLTF2
from trimesh.visual.material import PBRMaterial

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "app" / "src" / "main" / "assets" / "models" / "cup.glb"
GENERIC_OUTPUT = ROOT / "app" / "src" / "main" / "assets" / "models" / "generic.glb"
DEFAULT_SOURCE = ROOT / "scripts" / "cup_source.glb"

# Specs measured from the current production cup.glb (Blender export).
DESIGN_TEXTURE_SIZE = (1024, 1024)
PRINT_UV_U_RANGE = (0.55, 0.98)
PRINT_UV_V_RANGE = (0.40, 0.84)

MATERIAL_NAME = "MugMaterial"
BASE_COLOR_FACTOR = [1.0, 1.0, 1.0, 1.0]
METALLIC_FACTOR = 0.0
ROUGHNESS_FACTOR = 0.8211145618000169

# Procedural fallback proportions (meters) — only used with --procedural.
R_OUTER = 0.045
R_INNER = 0.038
HEIGHT = 0.11
BOTTOM_THICKNESS = 0.006
SECTIONS = 72
HANDLE_TUBE_R = 0.008
HANDLE_Z_LOW = 0.022
HANDLE_Z_HIGH = 0.088
HANDLE_BULGE = 0.024
HANDLE_SEGMENTS = 32
PRINT_ARC = math.radians(120)
# Inset within the UV island so the design sits below the rim and above the base.
PRINT_V_INSET = 0.10
WHITE_UV = np.array([0.001, 0.001], dtype=np.float32)
MIN_PRINTABLE_VERTS = 500
MIN_PRINTABLE_U_SPAN_RATIO = 0.80
MIN_PRINTABLE_V_SPAN_RATIO = 0.60


def _classify_mug_surfaces(
    vertices: np.ndarray,
    normals: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, float, int, list[int], int]:
    """Classify mug vertices and return printable mask plus geometry metadata."""
    extents = vertices.max(axis=0) - vertices.min(axis=0)
    vertical_axis = int(np.argmax(extents))
    radial_axes = [axis for axis in range(3) if axis != vertical_axis]
    primary_radial_axis = radial_axes[0]

    radial_positions = vertices[:, radial_axes]
    radius = np.linalg.norm(radial_positions, axis=1)
    body_radius = float(np.percentile(radius, 50))
    pos_peak = float(vertices[:, primary_radial_axis].max())
    neg_peak = abs(float(vertices[:, primary_radial_axis].min()))
    handle_on_positive = pos_peak <= neg_peak

    if handle_on_positive:
        on_handle = vertices[:, primary_radial_axis] > body_radius * 0.35
        away_from_handle = vertices[:, primary_radial_axis] < -body_radius * 0.15
    else:
        on_handle = vertices[:, primary_radial_axis] < -body_radius * 0.35
        away_from_handle = vertices[:, primary_radial_axis] > body_radius * 0.15

    normal_radial = normals[:, radial_axes]
    cyl_outward = (np.linalg.norm(normal_radial, axis=1) > 0.5) & (
        np.abs(normals[:, vertical_axis]) < 0.45
    )
    on_outer_wall = cyl_outward & ~on_handle & (radius > body_radius * 0.85)

    front_theta = _detect_front_theta(
        vertices,
        radial_axes,
        primary_radial_axis,
        handle_on_positive,
        on_outer_wall,
        away_from_handle,
    )

    radial_dirs = radial_positions / np.linalg.norm(radial_positions, axis=1, keepdims=True)
    front_vec = np.array([math.cos(front_theta), math.sin(front_theta)], dtype=np.float64)
    angular_dist = np.arccos(np.clip(radial_dirs @ front_vec, -1.0, 1.0))
    on_printable_outer = on_outer_wall & (angular_dist <= PRINT_ARC / 2.0)

    return (
        on_printable_outer,
        on_outer_wall,
        ~(on_printable_outer | on_outer_wall),
        front_theta,
        vertical_axis,
        radial_axes,
        primary_radial_axis,
    )


def _detect_front_theta(
    vertices: np.ndarray,
    radial_axes: list[int],
    primary_radial_axis: int,
    handle_on_positive: bool,
    on_outer_wall: np.ndarray,
    away_from_handle: np.ndarray,
) -> float:
    """Find the mug face opposite the handle from mesh geometry."""
    candidates = on_outer_wall & away_from_handle
    if not np.any(candidates):
        return math.pi if handle_on_positive else 0.0

    if handle_on_positive:
        threshold = float(np.percentile(vertices[candidates, primary_radial_axis], 10))
        front_mask = candidates & (vertices[:, primary_radial_axis] <= threshold)
    else:
        threshold = float(np.percentile(vertices[candidates, primary_radial_axis], 90))
        front_mask = candidates & (vertices[:, primary_radial_axis] >= threshold)

    if not np.any(front_mask):
        front_mask = candidates

    front_thetas = np.arctan2(
        vertices[front_mask, radial_axes[1]],
        vertices[front_mask, radial_axes[0]],
    )
    return float(np.median(front_thetas))


def _printable_u_from_theta(theta: float, front_theta: float) -> float | None:
    delta = (theta - front_theta + math.pi) % (2.0 * math.pi) - math.pi
    if abs(delta) > PRINT_ARC / 2.0:
        return None
    return 0.5 + delta / PRINT_ARC


def _mug_surface_masks(
    vertices: np.ndarray,
    normals: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Classify mug vertices: printable outer wall, other outer wall, everything else."""
    on_printable_outer, on_outer_wall, other, *_ = _classify_mug_surfaces(vertices, normals)
    return on_printable_outer, on_outer_wall, other


def remap_mug_uvs(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    """Map printable outer wall to the design island; pin all other surfaces to white."""
    if mesh.visual.uv is None or len(mesh.visual.uv) != len(mesh.vertices):
        raise ValueError("Mug mesh is missing per-vertex UVs.")

    vertices = mesh.vertices
    uvs = mesh.visual.uv.copy()
    (
        on_printable_outer,
        _,
        _,
        front_theta,
        vertical_axis,
        radial_axes,
        _,
    ) = _classify_mug_surfaces(vertices, mesh.vertex_normals)

    z_min = float(vertices[:, vertical_axis].min())
    z_max = float(vertices[:, vertical_axis].max())

    u_lo, u_hi = PRINT_UV_U_RANGE
    v_lo, v_hi = PRINT_UV_V_RANGE

    uvs[:] = WHITE_UV

    printable_indices = np.where(on_printable_outer)[0]
    for index in printable_indices:
        theta = math.atan2(
            vertices[index, radial_axes[1]],
            vertices[index, radial_axes[0]],
        )
        u = _printable_u_from_theta(theta, front_theta)
        if u is None:
            continue
        height = vertices[index, vertical_axis]
        v_norm = (height - z_min) / max(z_max - z_min, 1e-6)
        v = PRINT_V_INSET + v_norm * (1.0 - 2.0 * PRINT_V_INSET)
        uvs[index] = [
            float(u_lo + np.clip(u, 0.0, 1.0) * (u_hi - u_lo)),
            float(v_lo + v * (v_hi - v_lo)),
        ]

    mesh.visual = trimesh.visual.TextureVisuals(uv=uvs, material=mesh.visual.material)
    return mesh


def normalize_gltf_material(gltf: GLTF2) -> None:
    if not gltf.materials:
        raise ValueError("GLB has no materials; add a PBR material at index 0 in Blender.")

    material = gltf.materials[0]
    material.name = MATERIAL_NAME
    material.doubleSided = True
    pbr = material.pbrMetallicRoughness
    if pbr is None:
        raise ValueError("Material 0 must use pbrMetallicRoughness.")

    pbr.baseColorFactor = list(BASE_COLOR_FACTOR)
    pbr.metallicFactor = METALLIC_FACTOR
    pbr.roughnessFactor = ROUGHNESS_FACTOR
    pbr.baseColorTexture = None


def _printable_uv_mask(uv: np.ndarray) -> np.ndarray:
    return ~np.all(np.abs(uv - WHITE_UV) < 0.01, axis=1)


def validate_mesh(mesh: trimesh.Trimesh) -> list[str]:
    warnings: list[str] = []
    if len(mesh.vertices) < 100:
        warnings.append(f"Very low vertex count ({len(mesh.vertices)}); expected a detailed Blender mug.")
    if mesh.visual.uv is None or len(mesh.visual.uv) != len(mesh.vertices):
        warnings.append("Missing per-vertex UVs (TEXCOORD_0). Unwrap in Blender before export.")

    uv = mesh.visual.uv
    if uv is not None and len(uv) > 0:
        u_min, u_max = float(uv[:, 0].min()), float(uv[:, 0].max())
        v_min, v_max = float(uv[:, 1].min()), float(uv[:, 1].max())
        if u_max > 1.5 or u_min < -0.1:
            warnings.append(f"UV U range ({u_min:.2f}..{u_max:.2f}) looks unusual; verify unwrap.")
        if v_max > 1.0 or v_min < 0.0:
            warnings.append(f"UV V range ({v_min:.2f}..{v_max:.2f}) extends outside 0..1.")

        printable = _printable_uv_mask(uv)
        printable_count = int(printable.sum())
        if printable_count < MIN_PRINTABLE_VERTS:
            warnings.append(
                f"Only {printable_count} printable vertices (expected >= {MIN_PRINTABLE_VERTS}); "
                "front-face UV remap may be too narrow."
            )
        elif printable_count > 0:
            printable_uv = uv[printable]
            u_lo, u_hi = PRINT_UV_U_RANGE
            v_lo, v_hi = PRINT_UV_V_RANGE
            u_span = float(printable_uv[:, 0].max() - printable_uv[:, 0].min())
            v_span = float(printable_uv[:, 1].max() - printable_uv[:, 1].min())
            island_u = u_hi - u_lo
            island_v = v_hi - v_lo
            if u_span < island_u * MIN_PRINTABLE_U_SPAN_RATIO:
                warnings.append(
                    f"Printable U span ({u_span:.3f}) is less than "
                    f"{MIN_PRINTABLE_U_SPAN_RATIO:.0%} of island width ({island_u:.3f})."
                )
            if v_span < island_v * MIN_PRINTABLE_V_SPAN_RATIO:
                warnings.append(
                    f"Printable V span ({v_span:.3f}) is less than "
                    f"{MIN_PRINTABLE_V_SPAN_RATIO:.0%} of island height ({island_v:.3f})."
                )

    return warnings


def process_blender_glb(source: Path, output: Path) -> trimesh.Trimesh:
    if not source.exists():
        raise FileNotFoundError(f"Source GLB not found: {source}")

    gltf = GLTF2().load(source.as_posix())
    normalize_gltf_material(gltf)

    output.parent.mkdir(parents=True, exist_ok=True)
    gltf.save(output.as_posix())

    mesh = trimesh.load(output, force="mesh")
    if not isinstance(mesh, trimesh.Trimesh):
        raise TypeError("Expected a single mesh in cup.glb")

    mesh = remap_mug_uvs(mesh)
    mesh.export(output, file_type="glb")

    remapped_gltf = GLTF2().load(output.as_posix())
    normalize_gltf_material(remapped_gltf)
    remapped_gltf.save(output.as_posix())

    return trimesh.load(output, force="mesh")


def build_hollow_body() -> trimesh.Trimesh:
    outer = trimesh.creation.cylinder(radius=R_OUTER, height=HEIGHT, sections=SECTIONS)
    inner = trimesh.creation.cylinder(
        radius=R_INNER,
        height=HEIGHT - BOTTOM_THICKNESS,
        sections=SECTIONS,
    )
    inner.apply_translation([0.0, 0.0, BOTTOM_THICKNESS / 2.0])
    return outer.difference(inner)


def build_handle() -> trimesh.Trimesh:
    z_center = (HANDLE_Z_LOW + HANDLE_Z_HIGH) / 2.0
    half_span = (HANDLE_Z_HIGH - HANDLE_Z_LOW) / 2.0
    t = np.linspace(0.0, math.pi, HANDLE_SEGMENTS)
    path = np.column_stack(
        [
            R_OUTER + HANDLE_TUBE_R * 0.35 + HANDLE_BULGE * np.sin(t),
            np.zeros_like(t),
            z_center + half_span * np.cos(t),
        ]
    )

    pieces: list[trimesh.Trimesh] = []
    for i in range(len(path) - 1):
        pieces.append(
            trimesh.creation.cylinder(
                radius=HANDLE_TUBE_R,
                segment=[path[i], path[i + 1]],
                sections=14,
            )
        )
    for z in (HANDLE_Z_LOW, HANDLE_Z_HIGH):
        pieces.append(
            trimesh.creation.cylinder(
                radius=HANDLE_TUBE_R,
                segment=[[R_OUTER - 0.001, 0.0, z], [R_OUTER + HANDLE_TUBE_R * 0.8, 0.0, z]],
                sections=14,
            )
        )
    return trimesh.util.concatenate(pieces)


def assign_procedural_uvs(mesh: trimesh.Trimesh) -> np.ndarray:
    verts = mesh.vertices
    uvs = np.zeros((len(verts), 2), dtype=np.float32)
    z_min = -HEIGHT / 2.0
    z_max = HEIGHT / 2.0
    front_theta = math.pi

    for i, (x, y, z) in enumerate(verts):
        r = math.hypot(x, y)
        theta = math.atan2(y, x)
        on_outer_wall = abs(r - R_OUTER) < 0.004 and z > z_min + 0.004
        on_inner_wall = abs(r - R_INNER) < 0.004 and z > z_min + 0.004
        on_handle = x > R_OUTER * 0.55 and abs(y) < HANDLE_TUBE_R * 2.5

        if on_outer_wall and not on_handle:
            delta = (theta - front_theta + math.pi) % (2.0 * math.pi) - math.pi
            if abs(delta) <= PRINT_ARC / 2.0:
                u = (delta + PRINT_ARC / 2.0) / PRINT_ARC
                v = (z - z_min) / (z_max - z_min)
                uvs[i] = [np.clip(u, 0.0, 1.0), np.clip(v, 0.0, 1.0)]
            else:
                uvs[i] = [0.0, np.clip((z - z_min) / (z_max - z_min), 0.0, 1.0)]
        elif on_inner_wall:
            uvs[i] = [0.01, 0.01]
        elif on_handle:
            uvs[i] = [0.5, 0.5]
        else:
            uvs[i] = [0.0, 0.0]
    return uvs


def build_procedural_mug() -> trimesh.Trimesh:
    body = build_hollow_body()
    handle = build_handle()
    mug = trimesh.util.concatenate([body, handle])
    uvs = assign_procedural_uvs(mug)
    material = PBRMaterial(
        name=MATERIAL_NAME,
        baseColorFactor=BASE_COLOR_FACTOR,
        metallicFactor=METALLIC_FACTOR,
        roughnessFactor=ROUGHNESS_FACTOR,
    )
    mug.visual = trimesh.visual.TextureVisuals(uv=uvs, material=material)
    mug.merge_vertices()
    mug.fix_normals()
    return mug


def print_report(mesh: trimesh.Trimesh, output: Path, mode: str) -> int:
    warnings = validate_mesh(mesh)
    print(f"Mode: {mode}")
    print(f"Wrote {output}")
    print(f"  vertices: {len(mesh.vertices)}")
    print(f"  faces: {len(mesh.faces)}")
    print(f"  file size: {output.stat().st_size // 1024} KB")
    print(f"  material: {MATERIAL_NAME}")
    print(f"  design texture: {DESIGN_TEXTURE_SIZE[0]}x{DESIGN_TEXTURE_SIZE[1]} px")
    print(
        "  printable UV guide (current Blender mug): "
        f"U {PRINT_UV_U_RANGE[0]:.2f}..{PRINT_UV_U_RANGE[1]:.2f}, "
        f"V {PRINT_UV_V_RANGE[0]:.2f}..{PRINT_UV_V_RANGE[1]:.2f}"
    )
    if warnings:
        print("Warnings:")
        for warning in warnings:
            print(f"  - {warning}")
        return 1
    return 0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Prepare cup.glb for Dracos.")
    parser.add_argument(
        "--source",
        type=Path,
        default=None,
        help=f"Blender export to process (default: normalize {OUTPUT.name} in place, "
        f"or {DEFAULT_SOURCE.name} if --from-default-source).",
    )
    parser.add_argument(
        "--from-default-source",
        action="store_true",
        help=f"Process {DEFAULT_SOURCE.relative_to(ROOT)} into the app asset.",
    )
    parser.add_argument(
        "--procedural",
        action="store_true",
        help="Build a simple procedural mug instead of using the Blender mesh.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=OUTPUT,
        help=f"Output GLB path (default: {OUTPUT.relative_to(ROOT)}).",
    )
    return parser.parse_args()


def _sync_generic_asset(cup_path: Path) -> None:
    if cup_path.resolve() != GENERIC_OUTPUT.resolve():
        GENERIC_OUTPUT.write_bytes(cup_path.read_bytes())


def main() -> int:
    args = parse_args()
    output: Path = args.output
    output.parent.mkdir(parents=True, exist_ok=True)

    if args.procedural:
        mug = remap_mug_uvs(build_procedural_mug())
        mug.export(output, file_type="glb")
        remapped_gltf = GLTF2().load(output.as_posix())
        normalize_gltf_material(remapped_gltf)
        remapped_gltf.save(output.as_posix())
        mug = trimesh.load(output, force="mesh")
        if output.resolve() == OUTPUT.resolve():
            _sync_generic_asset(output)
        return print_report(mug, output, mode="procedural")

    if args.from_default_source:
        source = DEFAULT_SOURCE
    elif args.source is not None:
        source = args.source
    else:
        source = output

    mug = process_blender_glb(source, output)
    if output.resolve() == OUTPUT.resolve():
        _sync_generic_asset(output)
    return print_report(mug, output, mode=f"blender ({source.name})")


if __name__ == "__main__":
    sys.exit(main())
