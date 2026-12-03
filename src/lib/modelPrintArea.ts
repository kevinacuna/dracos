import * as THREE from 'three';
import type { ProductType } from '../types/dracos';

export type ShirtPlacementPreset = 'middle' | 'leftChest' | 'rightChest' | 'back';

export interface DesignPlacement {
  /** Normalized center X in printable UV space [0..1] (0.5 = horizontal center) */
  centerU: number;
  /** Normalized center Y in printable UV space [0..1] (0.5 = vertical middle, 1 = top) */
  centerV: number;
  /** Fraction of printable zone box to fit inside (0.2..1.0) */
  boxScale: number;
}

export interface PrintSurfaceInfo {
  mesh: THREE.Mesh;
  aspectRatio: number;
  displayWidthCm: number;
  displayHeightCm: number;
  usesStandardUvFlipY: boolean;
}

export interface DetectedPrintZone {
  kind: 'mug' | 'shirt' | 'pencil' | 'generic';
  printableWidth: number;
  printableHeight: number;
  aspectRatio: number;
  displayWidthCm: number;
  displayHeightCm: number;
  handleExcludedDegrees?: number;
  printableArcDegrees?: number;
  hasAccentZone?: boolean;
  usesStandardUvFlipY: boolean;
  frontSurface: PrintSurfaceInfo;
  backSurface?: PrintSurfaceInfo;
}

export const SHIRT_PRESET_PLACEMENTS: Record<
  ShirtPlacementPreset,
  DesignPlacement
> = {
  middle: { centerU: 0.5, centerV: 0.58, boxScale: 0.74 },
  leftChest: { centerU: 0.71, centerV: 0.73, boxScale: 0.34 },
  rightChest: { centerU: 0.29, centerV: 0.73, boxScale: 0.34 },
  back: { centerU: 0.5, centerV: 0.62, boxScale: 0.76 },
};

export const MUG_DEFAULT_PLACEMENT: DesignPlacement = {
  centerU: 0.5,
  centerV: 0.5,
  boxScale: 0.96,
};

export const PENCIL_DEFAULT_PLACEMENT: DesignPlacement = {
  centerU: 0.5,
  centerV: 0.5,
  boxScale: 0.88,
};

export const GENERIC_DEFAULT_PLACEMENT: DesignPlacement = {
  centerU: 0.5,
  centerV: 0.5,
  boxScale: 0.94,
};

const HANDLE_RADIAL_THRESHOLD = 1.08;
const HANDLE_CLEARANCE_RAD = (18 * Math.PI) / 180;
const MUG_REF_HEIGHT_CM = 9.5;
const SHIRT_REF_CHEST_CM = 50.0;
const PENCIL_REF_LENGTH_CM = 17.5;

function angleDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

function positiveAngle(a: number): number {
  const twoPi = Math.PI * 2;
  return ((a % twoPi) + twoPi) % twoPi;
}

function getWorldVerticesAndNormals(
  mesh: THREE.Mesh,
  geometry: THREE.BufferGeometry,
): { positions: Float32Array; normals: Float32Array; count: number } {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) {
    throw new Error('Mesh geometry is missing position attribute.');
  }
  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const nrmAttr = geometry.getAttribute('normal');
  const count = posAttr.count;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);

  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
    positions[i * 3] = v.x;
    positions[i * 3 + 1] = v.y;
    positions[i * 3 + 2] = v.z;

    n.fromBufferAttribute(nrmAttr, i).applyMatrix3(normalMatrix).normalize();
    normals[i * 3] = n.x;
    normals[i * 3 + 1] = n.y;
    normals[i * 3 + 2] = n.z;
  }

  return { positions, normals, count };
}

function disposeMaterialSet(
  material: THREE.Material | THREE.Material[] | undefined,
): void {
  if (!material) return;
  const list = Array.isArray(material) ? material : [material];
  for (const m of list) {
    m?.dispose();
  }
}

function cloneMaterialPreservingFinish(
  source: THREE.Material | THREE.Material[] | undefined,
  roughnessFallback: number,
): THREE.MeshStandardMaterial {
  const first = Array.isArray(source) ? source[0] : source;
  const srcStd = first as THREE.MeshStandardMaterial | undefined;
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness:
      typeof srcStd?.roughness === 'number' ? srcStd.roughness : roughnessFallback,
    metalness: typeof srcStd?.metalness === 'number' ? srcStd.metalness : 0.0,
    envMapIntensity: 0.85,
    side: THREE.DoubleSide,
  });
}

function ensureIndexedGeometry(geometry: THREE.BufferGeometry): Uint32Array {
  const index = geometry.getIndex();
  if (index) {
    const arr = index.array;
    const out = new Uint32Array(arr.length);
    for (let i = 0; i < arr.length; i++) out[i] = arr[i];
    return out;
  }
  const count = geometry.getAttribute('position').count;
  const out = new Uint32Array(count);
  for (let i = 0; i < count; i++) out[i] = i;
  return out;
}

function prepareMugPrintZone(root: THREE.Group): DetectedPrintZone | null {
  let primaryMesh: THREE.Mesh | null = null;
  let maxVerts = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const count = mesh.geometry?.getAttribute('position')?.count ?? 0;
    if (count > maxVerts) {
      maxVerts = count;
      primaryMesh = mesh;
    }
  });

  if (!primaryMesh) return null;
  const mesh: THREE.Mesh = primaryMesh;
  const geometry = mesh.geometry;
  const { positions, normals, count } = getWorldVerticesAndNormals(mesh, geometry);

  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 0; i < count; i++) {
    const y = positions[i * 3 + 1];
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }
  const totalHeight = Math.max(yMax - yMin, 1e-4);

  // Use the top rim (above any handle attachment) to locate the cylinder axis and outer radius
  let rimMinX = Infinity;
  let rimMaxX = -Infinity;
  let rimMinZ = Infinity;
  let rimMaxZ = -Infinity;
  const rimCutoff = yMax - 0.05 * totalHeight;
  for (let i = 0; i < count; i++) {
    const y = positions[i * 3 + 1];
    if (y >= rimCutoff) {
      const x = positions[i * 3];
      const z = positions[i * 3 + 2];
      if (x < rimMinX) rimMinX = x;
      if (x > rimMaxX) rimMaxX = x;
      if (z < rimMinZ) rimMinZ = z;
      if (z > rimMaxZ) rimMaxZ = z;
    }
  }

  const cx = (rimMinX + rimMaxX) / 2;
  const cz = (rimMinZ + rimMaxZ) / 2;

  let outerR = 0;
  for (let i = 0; i < count; i++) {
    const y = positions[i * 3 + 1];
    if (y >= rimCutoff) {
      const r = Math.hypot(positions[i * 3] - cx, positions[i * 3 + 2] - cz);
      if (r > outerR) outerR = r;
    }
  }
  if (outerR < 1e-4) return null;

  // Detect handle vertices protruding outside the outer cylindrical wall
  const handleThetas: number[] = [];
  for (let i = 0; i < count; i++) {
    const dx = positions[i * 3] - cx;
    const dz = positions[i * 3 + 2] - cz;
    const r = Math.hypot(dx, dz);
    if (r > outerR * HANDLE_RADIAL_THRESHOLD) {
      handleThetas.push(Math.atan2(dz, dx));
    }
  }

  let hasHandle = false;
  let handleCenter = -Math.PI * 0.72;
  let excludedHalfArc = 0;

  if (handleThetas.length >= 12) {
    hasHandle = true;
    let sinSum = 0;
    let cosSum = 0;
    for (const t of handleThetas) {
      sinSum += Math.sin(t);
      cosSum += Math.cos(t);
    }
    handleCenter = Math.atan2(sinSum, cosSum);
    let maxOffset = 0;
    for (const t of handleThetas) {
      const diff = Math.abs(angleDiff(t, handleCenter));
      if (diff > maxOffset) maxOffset = diff;
    }
    excludedHalfArc = Math.min(Math.PI * 0.45, maxOffset + HANDLE_CLEARANCE_RAD);
  }

  const printableArc = Math.PI * 2 - 2 * excludedHalfArc;
  const yPrintMin = yMin + 0.065 * totalHeight;
  const yPrintMax = yMax - 0.055 * totalHeight;
  const printableHeight = Math.max(yPrintMax - yPrintMin, 1e-4);
  const printableWidth = outerR * printableArc;
  const aspectRatio = printableWidth / printableHeight;

  const isPrintableVert = new Uint8Array(count);
  const isHandleVert = new Uint8Array(count);
  const isInnerVert = new Uint8Array(count);
  const thetaStart = handleCenter + excludedHalfArc;
  const uvArray = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    const dx = positions[i * 3] - cx;
    const y = positions[i * 3 + 1];
    const dz = positions[i * 3 + 2] - cz;
    const r = Math.hypot(dx, dz);
    const ny = normals[i * 3 + 1];

    const radialDot =
      (dx * normals[i * 3] + dz * normals[i * 3 + 2]) / Math.max(r, 1e-6);
    const theta = Math.atan2(dz, dx);
    const outsideHandle =
      !hasHandle || Math.abs(angleDiff(theta, handleCenter)) >= excludedHalfArc;

    if (hasHandle && r > outerR * 1.058) {
      isHandleVert[i] = 1;
    } else if (
      (radialDot < -0.25 && r < outerR * 0.99) ||
      (y >= yMin + 0.065 * totalHeight &&
        y <= yMin + 0.14 * totalHeight &&
        r < outerR * 0.95 &&
        ny > 0.25)
    ) {
      isInnerVert[i] = 1;
    }

    const printable =
      r >= outerR * 0.95 &&
      r <= outerR * 1.055 &&
      y >= yPrintMin &&
      y <= yPrintMax &&
      radialDot >= 0.6 &&
      outsideHandle;

    if (printable) {
      isPrintableVert[i] = 1;
      // Moving right on the front mug face decreases theta, so invert offset for left-to-right u
      const offset = positiveAngle(theta - thetaStart);
      const u = THREE.MathUtils.clamp(1.0 - offset / printableArc, 0, 1);
      const v = THREE.MathUtils.clamp((y - yPrintMin) / printableHeight, 0, 1);
      uvArray[i * 2] = u;
      uvArray[i * 2 + 1] = v;
    } else {
      uvArray[i * 2] = 0.002;
      uvArray[i * 2 + 1] = 0.002;
    }
  }

  const rawIndices = ensureIndexedGeometry(geometry);
  const baseIndices: number[] = [];
  const printIndices: number[] = [];
  const accentIndices: number[] = [];

  for (let t = 0; t < rawIndices.length; t += 3) {
    const a = rawIndices[t];
    const b = rawIndices[t + 1];
    const c = rawIndices[t + 2];
    if (isPrintableVert[a] && isPrintableVert[b] && isPrintableVert[c]) {
      printIndices.push(a, b, c);
    } else if (
      isHandleVert[a] ||
      isHandleVert[b] ||
      isHandleVert[c] ||
      (isInnerVert[a] && isInnerVert[b] && isInnerVert[c])
    ) {
      accentIndices.push(a, b, c);
    } else {
      baseIndices.push(a, b, c);
    }
  }

  if (printIndices.length < 60) {
    return null;
  }

  const hasAccentZone = accentIndices.length >= 30;
  const reordered = new Uint32Array(
    baseIndices.length + printIndices.length + accentIndices.length,
  );
  reordered.set(baseIndices, 0);
  reordered.set(printIndices, baseIndices.length);
  if (accentIndices.length > 0) {
    reordered.set(accentIndices, baseIndices.length + printIndices.length);
  }

  geometry.setAttribute('uv', new THREE.BufferAttribute(uvArray, 2));
  geometry.setIndex(new THREE.BufferAttribute(reordered, 1));
  geometry.clearGroups();
  geometry.addGroup(0, baseIndices.length, 0);
  geometry.addGroup(baseIndices.length, printIndices.length, 1);
  if (hasAccentZone) {
    geometry.addGroup(
      baseIndices.length + printIndices.length,
      accentIndices.length,
      2,
    );
  } else if (accentIndices.length > 0) {
    geometry.clearGroups();
    reordered.set(baseIndices, 0);
    reordered.set(accentIndices, baseIndices.length);
    reordered.set(printIndices, baseIndices.length + accentIndices.length);
    geometry.setIndex(new THREE.BufferAttribute(reordered, 1));
    geometry.addGroup(0, baseIndices.length + accentIndices.length, 0);
    geometry.addGroup(
      baseIndices.length + accentIndices.length,
      printIndices.length,
      1,
    );
  }

  const baseMaterial = cloneMaterialPreservingFinish(mesh.material, 0.26);
  const printMaterial = cloneMaterialPreservingFinish(mesh.material, 0.22);
  const accentMaterial = cloneMaterialPreservingFinish(mesh.material, 0.24);
  disposeMaterialSet(mesh.material);
  mesh.material = hasAccentZone
    ? [baseMaterial, printMaterial, accentMaterial]
    : [baseMaterial, printMaterial];
  mesh.userData.dracosBaseMaterial = baseMaterial;
  mesh.userData.dracosPrintMaterial = printMaterial;
  if (hasAccentZone) {
    mesh.userData.dracosAccentMaterial = accentMaterial;
  } else {
    accentMaterial.dispose();
  }

  root.traverse((obj) => {
    const other = obj as THREE.Mesh;
    if (!other.isMesh || other === mesh) return;
    const mat = cloneMaterialPreservingFinish(other.material, 0.28);
    disposeMaterialSet(other.material);
    other.material = mat;
    other.userData.dracosBaseMaterial = mat;
  });

  const cmScale = MUG_REF_HEIGHT_CM / totalHeight;
  const displayWidthCm = Number((printableWidth * cmScale).toFixed(1));
  const displayHeightCm = Number((printableHeight * cmScale).toFixed(1));

  return {
    kind: 'mug',
    printableWidth,
    printableHeight,
    aspectRatio,
    displayWidthCm,
    displayHeightCm,
    handleExcludedDegrees: Math.round(((2 * excludedHalfArc) * 180) / Math.PI),
    printableArcDegrees: Math.round((printableArc * 180) / Math.PI),
    hasAccentZone,
    usesStandardUvFlipY: true,
    frontSurface: {
      mesh,
      aspectRatio,
      displayWidthCm,
      displayHeightCm,
      usesStandardUvFlipY: true,
    },
  };
}

function getNodeHierarchyName(obj: THREE.Object3D): string {
  const parts: string[] = [];
  let cursor: THREE.Object3D | null = obj;
  while (cursor) {
    if (cursor.name) parts.push(cursor.name);
    cursor = cursor.parent;
  }
  return parts.join(' ').toLowerCase();
}

interface ShirtPanelCandidate {
  mesh: THREE.Mesh;
  positions: Float32Array;
  normals: Float32Array;
  count: number;
  avgNz: number;
  area: number;
  nameHint: string;
}

function configureTorsoPanelPrintArea(
  panel: ShirtPanelCandidate,
  facingSign: 1 | -1,
): {
  surface: PrintSurfaceInfo;
  printableWidth: number;
  printableHeight: number;
} | null {
  const { mesh, positions, normals, count } = panel;

  let xMin = Infinity;
  let xMax = -Infinity;
  for (let i = 0; i < count; i++) {
    if (normals[i * 3 + 2] * facingSign < 0.25) continue;
    const x = positions[i * 3];
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
  }
  if (!Number.isFinite(xMin) || !Number.isFinite(xMax)) return null;

  const torsoWidth = Math.max(xMax - xMin, 1e-4);
  const approxCenterX = (xMin + xMax) / 2;

  let collarBottomY = -Infinity;
  let hemY = Infinity;
  for (let i = 0; i < count; i++) {
    if (normals[i * 3 + 2] * facingSign < 0.25) continue;
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    if (Math.abs(x - approxCenterX) < torsoWidth * 0.08) {
      if (y > collarBottomY) collarBottomY = y;
      if (y < hemY) hemY = y;
    }
  }
  const centerTorsoH = Math.max(collarBottomY - hemY, 1e-4);

  const chestBandLow = hemY + 0.45 * centerTorsoH;
  const chestBandHigh = hemY + 0.8 * centerTorsoH;
  let chestMinX = Infinity;
  let chestMaxX = -Infinity;
  for (let i = 0; i < count; i++) {
    if (normals[i * 3 + 2] * facingSign < 0.25) continue;
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    if (y >= chestBandLow && y <= chestBandHigh) {
      if (x < chestMinX) chestMinX = x;
      if (x > chestMaxX) chestMaxX = x;
    }
  }
  const chestWidth = Math.max(chestMaxX - chestMinX, torsoWidth * 0.75);
  const chestCenterX = (chestMinX + chestMaxX) / 2;

  // Full outer torso printable area (between side seams, below collar, above bottom hem)
  const widthFactor = facingSign === 1 ? 0.78 : 0.76;
  const printableWidth = chestWidth * widthFactor;
  const yPrintMax = collarBottomY - 0.07 * centerTorsoH;
  const yPrintMin = hemY + 0.14 * centerTorsoH;
  const printableHeight = Math.max(yPrintMax - yPrintMin, 1e-4);
  const xPrintMin = chestCenterX - printableWidth / 2;
  const xPrintMax = chestCenterX + printableWidth / 2;
  const aspectRatio = printableWidth / printableHeight;

  const isPrintVert = new Uint8Array(count);
  const uvArray = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const nzFacing = normals[i * 3 + 2] * facingSign;
    const inside =
      nzFacing > 0.3 &&
      x >= xPrintMin &&
      x <= xPrintMax &&
      y >= yPrintMin &&
      y <= yPrintMax;

    if (inside) {
      isPrintVert[i] = 1;
    }

    // Back panel looks from -Z toward +Z, so viewer's left-to-right runs from +X to -X
    const uRaw =
      facingSign === 1
        ? (x - xPrintMin) / printableWidth
        : (xPrintMax - x) / printableWidth;
    uvArray[i * 2] = THREE.MathUtils.clamp(uRaw, 0, 1);
    uvArray[i * 2 + 1] = THREE.MathUtils.clamp(
      (y - yPrintMin) / printableHeight,
      0,
      1,
    );
  }

  const rawIndices = ensureIndexedGeometry(mesh.geometry);
  const fabricIndices: number[] = [];
  const printIndices: number[] = [];

  for (let t = 0; t < rawIndices.length; t += 3) {
    const a = rawIndices[t];
    const b = rawIndices[t + 1];
    const c = rawIndices[t + 2];
    if (isPrintVert[a] || isPrintVert[b] || isPrintVert[c]) {
      printIndices.push(a, b, c);
    } else {
      fabricIndices.push(a, b, c);
    }
  }

  if (printIndices.length < 30) {
    return null;
  }

  const reordered = new Uint32Array(fabricIndices.length + printIndices.length);
  reordered.set(fabricIndices, 0);
  reordered.set(printIndices, fabricIndices.length);

  mesh.geometry.setAttribute('uv', new THREE.BufferAttribute(uvArray, 2));
  mesh.geometry.setIndex(new THREE.BufferAttribute(reordered, 1));
  mesh.geometry.clearGroups();
  mesh.geometry.addGroup(0, fabricIndices.length, 0);
  mesh.geometry.addGroup(fabricIndices.length, printIndices.length, 1);

  const fabricMaterial = cloneMaterialPreservingFinish(mesh.material, 0.86);
  const printMaterial = cloneMaterialPreservingFinish(mesh.material, 0.82);
  disposeMaterialSet(mesh.material);
  mesh.material = [fabricMaterial, printMaterial];
  mesh.userData.dracosBaseMaterial = fabricMaterial;
  mesh.userData.dracosPrintMaterial = printMaterial;

  const cmScale = SHIRT_REF_CHEST_CM / chestWidth;
  return {
    surface: {
      mesh,
      aspectRatio,
      displayWidthCm: Number((printableWidth * cmScale).toFixed(1)),
      displayHeightCm: Number((printableHeight * cmScale).toFixed(1)),
      usesStandardUvFlipY: true,
    },
    printableWidth,
    printableHeight,
  };
}

function prepareShirtPrintZone(root: THREE.Group): DetectedPrintZone | null {
  const candidates: ShirtPanelCandidate[] = [];

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const { positions, normals, count } = getWorldVerticesAndNormals(
      mesh,
      mesh.geometry,
    );
    let nzSum = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      nzSum += normals[i * 3 + 2];
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const avgNz = nzSum / Math.max(count, 1);
    const area = (maxX - minX) * (maxY - minY);
    const nameHint = getNodeHierarchyName(mesh);
    candidates.push({ mesh, positions, normals, count, avgNz, area, nameHint });
  });

  const scorePanel = (c: ShirtPanelCandidate, sign: 1 | -1) => {
    if (c.avgNz * sign <= 0.2) return -1;
    const keyword = sign === 1 ? 'body_front' : 'body_back';
    const altKeyword = sign === 1 ? 'front' : 'back';
    const boost = c.nameHint.includes(keyword)
      ? 4
      : c.nameHint.includes(altKeyword)
        ? 2
        : 1;
    return c.area * boost * (c.count > 2000 ? 2 : 1);
  };

  const frontCandidate = [...candidates]
    .sort((a, b) => scorePanel(b, 1) - scorePanel(a, 1))[0];
  if (!frontCandidate || scorePanel(frontCandidate, 1) <= 0) return null;

  const frontSetup = configureTorsoPanelPrintArea(frontCandidate, 1);
  if (!frontSetup) return null;

  const backCandidate = [...candidates]
    .filter((c) => c.mesh !== frontCandidate.mesh)
    .sort((a, b) => scorePanel(b, -1) - scorePanel(a, -1))[0];

  let backSetup: ReturnType<typeof configureTorsoPanelPrintArea> = null;
  if (backCandidate && scorePanel(backCandidate, -1) > 0) {
    backSetup = configureTorsoPanelPrintArea(backCandidate, -1);
  }

  for (const item of candidates) {
    if (
      item.mesh === frontCandidate.mesh ||
      (backSetup && item.mesh === backCandidate?.mesh)
    ) {
      continue;
    }
    const mat = cloneMaterialPreservingFinish(item.mesh.material, 0.86);
    disposeMaterialSet(item.mesh.material);
    item.mesh.material = mat;
    item.mesh.userData.dracosBaseMaterial = mat;
  }

  return {
    kind: 'shirt',
    printableWidth: frontSetup.printableWidth,
    printableHeight: frontSetup.printableHeight,
    aspectRatio: frontSetup.surface.aspectRatio,
    displayWidthCm: frontSetup.surface.displayWidthCm,
    displayHeightCm: frontSetup.surface.displayHeightCm,
    usesStandardUvFlipY: true,
    frontSurface: frontSetup.surface,
    backSurface: backSetup?.surface,
  };
}

export function buildProceduralPencilScene(): {
  root: THREE.Group;
  zone: DetectedPrintZone;
} {
  const root = new THREE.Group();
  root.name = 'DracosProceduralPencil';

  const r = 0.044;
  const eraserLen = 0.068;
  const ferruleLen = 0.082;
  const barrelLen = 0.68;
  const woodLen = 0.125;
  const tipLen = 0.045;

  // Center total pencil around x = 0 (-0.50 .. +0.50)
  const eraserX = -0.5 + eraserLen / 2;
  const ferruleX = -0.5 + eraserLen + ferruleLen / 2;
  const barrelMinX = -0.5 + eraserLen + ferruleLen;
  const barrelX = barrelMinX + barrelLen / 2;
  const woodX = barrelMinX + barrelLen + woodLen / 2;
  const tipX = barrelMinX + barrelLen + woodLen + tipLen / 2;

  // 1. Pink Eraser + end cap
  const eraserGeo = new THREE.CylinderGeometry(r * 0.96, r * 0.96, eraserLen, 36);
  eraserGeo.rotateZ(-Math.PI / 2);
  const eraserMat = new THREE.MeshStandardMaterial({
    color: '#f28b9c',
    roughness: 0.78,
    metalness: 0.02,
    envMapIntensity: 0.75,
  });
  const eraserMesh = new THREE.Mesh(eraserGeo, eraserMat);
  eraserMesh.position.x = eraserX;
  eraserMesh.name = 'Pencil_Eraser';
  root.add(eraserMesh);

  // 2. Crimped Brass Ferrule
  const ferruleGeo = new THREE.CylinderGeometry(r * 1.03, r * 1.03, ferruleLen, 36);
  ferruleGeo.rotateZ(-Math.PI / 2);
  const ferruleMat = new THREE.MeshStandardMaterial({
    color: '#d4af37',
    roughness: 0.28,
    metalness: 0.78,
    envMapIntensity: 1.0,
  });
  const ferruleMesh = new THREE.Mesh(ferruleGeo, ferruleMat);
  ferruleMesh.position.x = ferruleX;
  ferruleMesh.name = 'Pencil_Ferrule';
  root.add(ferruleMesh);

  // Subtle ferrule crimp rings
  const ringMat = new THREE.MeshStandardMaterial({
    color: '#9c7c1c',
    roughness: 0.36,
    metalness: 0.7,
  });
  for (const offset of [-0.022, 0.022]) {
    const ringGeo = new THREE.TorusGeometry(r * 1.03, 0.0025, 10, 36);
    ringGeo.rotateY(Math.PI / 2);
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.x = ferruleX + offset;
    root.add(ringMesh);
  }

  // 3. Outer Printable Lacquered Barrel (seam at -Z back, v=0.5 centered at +Z front)
  const barrelGeo = new THREE.CylinderGeometry(
    r,
    r,
    barrelLen,
    48,
    1,
    true,
    Math.PI,
    Math.PI * 2,
  );
  barrelGeo.rotateZ(-Math.PI / 2);

  const posAttr = barrelGeo.getAttribute('position');
  const uvAttr = barrelGeo.getAttribute('uv');
  const uvArr = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i++) {
    const localX = posAttr.getX(i);
    const u = THREE.MathUtils.clamp((localX + barrelLen / 2) / barrelLen, 0, 1);
    const v = uvAttr.getX(i); // 0 (-Z) -> 0.25 (-Y) -> 0.5 (+Z front) -> 0.75 (+Y) -> 1 (-Z)
    uvArr[i * 2] = u;
    uvArr[i * 2 + 1] = v;
  }
  barrelGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));

  const barrelPrintMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.34,
    metalness: 0.04,
    envMapIntensity: 0.9,
  });
  const barrelMesh = new THREE.Mesh(barrelGeo, barrelPrintMat);
  barrelMesh.position.x = barrelX;
  barrelMesh.name = 'Pencil_Barrel_Printable';
  barrelMesh.userData.dracosPrintMaterial = barrelPrintMat;
  barrelMesh.userData.dracosBaseMaterial = barrelPrintMat;
  root.add(barrelMesh);

  // 4. Sharpened Cedar Wood Cone
  const woodGeo = new THREE.CylinderGeometry(0.011, r, woodLen, 36);
  woodGeo.rotateZ(-Math.PI / 2);
  const woodMat = new THREE.MeshStandardMaterial({
    color: '#e3b788',
    roughness: 0.84,
    metalness: 0.0,
    envMapIntensity: 0.6,
  });
  const woodMesh = new THREE.Mesh(woodGeo, woodMat);
  woodMesh.position.x = woodX;
  woodMesh.name = 'Pencil_WoodCone';
  root.add(woodMesh);

  // 5. Graphite Tip
  const tipGeo = new THREE.CylinderGeometry(0.0012, 0.011, tipLen, 24);
  tipGeo.rotateZ(-Math.PI / 2);
  const tipMat = new THREE.MeshStandardMaterial({
    color: '#23262d',
    roughness: 0.42,
    metalness: 0.25,
    envMapIntensity: 0.85,
  });
  const tipMesh = new THREE.Mesh(tipGeo, tipMat);
  tipMesh.position.x = tipX;
  tipMesh.name = 'Pencil_GraphiteTip';
  root.add(tipMesh);

  root.updateMatrixWorld(true);

  const circumference = 2 * Math.PI * r;
  const aspectRatio = barrelLen / circumference;
  const cmScale = PENCIL_REF_LENGTH_CM / 1.0;
  const displayWidthCm = Number((barrelLen * cmScale).toFixed(1));
  const displayHeightCm = Number((circumference * cmScale).toFixed(1));

  return {
    root,
    zone: {
      kind: 'pencil',
      printableWidth: barrelLen,
      printableHeight: circumference,
      aspectRatio,
      displayWidthCm,
      displayHeightCm,
      usesStandardUvFlipY: true,
      frontSurface: {
        mesh: barrelMesh,
        aspectRatio,
        displayWidthCm,
        displayHeightCm,
        usesStandardUvFlipY: true,
      },
    },
  };
}

function prepareGenericPrintZone(root: THREE.Group): DetectedPrintZone {
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const width = Math.max(size.x, 0.001);
  const height = Math.max(size.y, 0.001);
  const aspectRatio = width / height;

  let primaryMesh: THREE.Mesh | null = null;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!primaryMesh) primaryMesh = mesh;
    const mat = cloneMaterialPreservingFinish(mesh.material, 0.55);
    disposeMaterialSet(mesh.material);
    mesh.material = mat;
    mesh.userData.dracosPrintMaterial = mat;
    mesh.userData.dracosBaseMaterial = mat;
  });

  const cmScale = 10.0 / Math.max(width, height);
  const displayWidthCm = Number((width * cmScale).toFixed(1));
  const displayHeightCm = Number((height * cmScale).toFixed(1));

  return {
    kind: 'generic',
    printableWidth: width,
    printableHeight: height,
    aspectRatio,
    displayWidthCm,
    displayHeightCm,
    usesStandardUvFlipY: false,
    frontSurface: {
      mesh: primaryMesh!,
      aspectRatio,
      displayWidthCm,
      displayHeightCm,
      usesStandardUvFlipY: false,
    },
  };
}

function hasShirtHierarchy(root: THREE.Group): boolean {
  let found = false;
  root.traverse((obj) => {
    const name = obj.name.toLowerCase();
    if (
      name.includes('body_front') ||
      name.includes('sleeves') ||
      name.includes('t_shirt') ||
      name.includes('shirt')
    ) {
      found = true;
    }
  });
  return found;
}

export function prepareModelPrintArea(
  root: THREE.Group,
  productType: ProductType,
  modelUrl: string,
): DetectedPrintZone {
  root.updateMatrixWorld(true);
  const lowerUrl = modelUrl.toLowerCase();

  if (
    productType === 'SHIRT' ||
    lowerUrl.includes('shirt') ||
    lowerUrl.includes('camisa') ||
    hasShirtHierarchy(root)
  ) {
    const shirtZone = prepareShirtPrintZone(root);
    if (shirtZone) return shirtZone;
  }

  if (
    productType === 'CUP' ||
    lowerUrl.includes('cup') ||
    lowerUrl.includes('generic.glb')
  ) {
    const mugZone = prepareMugPrintZone(root);
    if (mugZone) return mugZone;
  }

  return prepareGenericPrintZone(root);
}
