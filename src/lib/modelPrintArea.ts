import * as THREE from 'three';
import type { ProductType } from '../types/dracos';

export interface DetectedPrintZone {
  kind: 'mug' | 'shirt' | 'generic';
  printableWidth: number;
  printableHeight: number;
  aspectRatio: number;
  displayWidthCm: number;
  displayHeightCm: number;
  handleExcludedDegrees?: number;
  printableArcDegrees?: number;
  usesStandardUvFlipY: boolean;
}

const HANDLE_RADIAL_THRESHOLD = 1.08;
const HANDLE_CLEARANCE_RAD = (18 * Math.PI) / 180;
const MUG_REF_HEIGHT_CM = 9.5;
const SHIRT_REF_CHEST_CM = 50.0;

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
  const thetaStart = handleCenter + excludedHalfArc;

  const uvArray = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    const dx = positions[i * 3] - cx;
    const y = positions[i * 3 + 1];
    const dz = positions[i * 3 + 2] - cz;
    const r = Math.hypot(dx, dz);

    const radialDot =
      (dx * normals[i * 3] + dz * normals[i * 3 + 2]) / Math.max(r, 1e-6);
    const theta = Math.atan2(dz, dx);
    const outsideHandle =
      !hasHandle || Math.abs(angleDiff(theta, handleCenter)) >= excludedHalfArc;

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

  for (let t = 0; t < rawIndices.length; t += 3) {
    const a = rawIndices[t];
    const b = rawIndices[t + 1];
    const c = rawIndices[t + 2];
    if (isPrintableVert[a] && isPrintableVert[b] && isPrintableVert[c]) {
      printIndices.push(a, b, c);
    } else {
      baseIndices.push(a, b, c);
    }
  }

  // Fallback to single generic mesh if classification yielded too few triangles
  if (printIndices.length < 60) {
    return null;
  }

  const reordered = new Uint32Array(baseIndices.length + printIndices.length);
  reordered.set(baseIndices, 0);
  reordered.set(printIndices, baseIndices.length);

  geometry.setAttribute('uv', new THREE.BufferAttribute(uvArray, 2));
  geometry.setIndex(new THREE.BufferAttribute(reordered, 1));
  geometry.clearGroups();
  geometry.addGroup(0, baseIndices.length, 0);
  geometry.addGroup(baseIndices.length, printIndices.length, 1);

  const baseMaterial = cloneMaterialPreservingFinish(mesh.material, 0.28);
  const printMaterial = cloneMaterialPreservingFinish(mesh.material, 0.24);
  disposeMaterialSet(mesh.material);
  mesh.material = [baseMaterial, printMaterial];
  mesh.userData.dracosBaseMaterial = baseMaterial;
  mesh.userData.dracosPrintMaterial = printMaterial;

  // Tag any secondary meshes on custom mug GLBs as base ceramic
  root.traverse((obj) => {
    const other = obj as THREE.Mesh;
    if (!other.isMesh || other === mesh) return;
    const mat = cloneMaterialPreservingFinish(other.material, 0.28);
    disposeMaterialSet(other.material);
    other.material = mat;
    other.userData.dracosBaseMaterial = mat;
  });

  const cmScale = MUG_REF_HEIGHT_CM / totalHeight;
  return {
    kind: 'mug',
    printableWidth,
    printableHeight,
    aspectRatio,
    displayWidthCm: Number((printableWidth * cmScale).toFixed(1)),
    displayHeightCm: Number((printableHeight * cmScale).toFixed(1)),
    handleExcludedDegrees: Math.round(((2 * excludedHalfArc) * 180) / Math.PI),
    printableArcDegrees: Math.round((printableArc * 180) / Math.PI),
    usesStandardUvFlipY: true,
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

function prepareShirtPrintZone(root: THREE.Group): DetectedPrintZone | null {
  const candidates: Array<{
    mesh: THREE.Mesh;
    score: number;
    positions: Float32Array;
    normals: Float32Array;
    count: number;
    avgNz: number;
  }> = [];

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
    const isFrontHint = nameHint.includes('body_front') || nameHint.includes('front');
    const score =
      avgNz > 0.2 ? area * (isFrontHint ? 4 : 1) * (count > 2000 ? 2 : 1) : -1;
    candidates.push({ mesh, score, positions, normals, count, avgNz });
  });

  candidates.sort((a, b) => b.score - a.score);
  const front = candidates[0];
  if (!front || front.score <= 0) return null;

  const { mesh: frontMesh, positions, normals, count } = front;
  let xMin = Infinity;
  let xMax = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3];
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
  }
  const torsoWidth = Math.max(xMax - xMin, 1e-4);
  const approxCenterX = (xMin + xMax) / 2;

  // Measure center collar dip & bottom hem
  let collarBottomY = -Infinity;
  let hemY = Infinity;
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    if (Math.abs(x - approxCenterX) < torsoWidth * 0.08) {
      if (y > collarBottomY) collarBottomY = y;
      if (y < hemY) hemY = y;
    }
  }
  const centerTorsoH = Math.max(collarBottomY - hemY, 1e-4);

  // Measure chest width across the mid-upper torso (between armholes and waist)
  const chestBandLow = hemY + 0.45 * centerTorsoH;
  const chestBandHigh = hemY + 0.78 * centerTorsoH;
  let chestMinX = Infinity;
  let chestMaxX = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    if (y >= chestBandLow && y <= chestBandHigh) {
      if (x < chestMinX) chestMinX = x;
      if (x > chestMaxX) chestMaxX = x;
    }
  }
  const chestWidth = Math.max(chestMaxX - chestMinX, torsoWidth * 0.75);
  const chestCenterX = (chestMinX + chestMaxX) / 2;

  // Standard front chest printable zone inside outer front torso
  const printableWidth = chestWidth * 0.62;
  const yPrintMax = collarBottomY - 0.09 * centerTorsoH;
  const yPrintMin = hemY + 0.29 * centerTorsoH;
  const printableHeight = Math.max(yPrintMax - yPrintMin, 1e-4);
  const xPrintMin = chestCenterX - printableWidth / 2;
  const xPrintMax = chestCenterX + printableWidth / 2;
  const aspectRatio = printableWidth / printableHeight;

  const isPrintVert = new Uint8Array(count);
  const uvArray = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const nz = normals[i * 3 + 2];
    const inside =
      nz > 0.25 &&
      x >= xPrintMin &&
      x <= xPrintMax &&
      y >= yPrintMin &&
      y <= yPrintMax;

    if (inside) {
      isPrintVert[i] = 1;
    }

    // Clamp planar chest UVs so border triangles transition smoothly into solid fabric border
    uvArray[i * 2] = THREE.MathUtils.clamp((x - xPrintMin) / printableWidth, 0, 1);
    uvArray[i * 2 + 1] = THREE.MathUtils.clamp(
      (y - yPrintMin) / printableHeight,
      0,
      1,
    );
  }

  const rawIndices = ensureIndexedGeometry(frontMesh.geometry);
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

  frontMesh.geometry.setAttribute('uv', new THREE.BufferAttribute(uvArray, 2));
  frontMesh.geometry.setIndex(new THREE.BufferAttribute(reordered, 1));
  frontMesh.geometry.clearGroups();
  frontMesh.geometry.addGroup(0, fabricIndices.length, 0);
  frontMesh.geometry.addGroup(fabricIndices.length, printIndices.length, 1);

  const fabricMaterial = cloneMaterialPreservingFinish(frontMesh.material, 0.86);
  const printMaterial = cloneMaterialPreservingFinish(frontMesh.material, 0.82);
  disposeMaterialSet(frontMesh.material);
  frontMesh.material = [fabricMaterial, printMaterial];
  frontMesh.userData.dracosBaseMaterial = fabricMaterial;
  frontMesh.userData.dracosPrintMaterial = printMaterial;

  // All remaining meshes (back, sleeves, collar ribbing, inner lining) stay solid garment color
  for (const item of candidates) {
    if (item.mesh === frontMesh) continue;
    const mat = cloneMaterialPreservingFinish(item.mesh.material, 0.86);
    disposeMaterialSet(item.mesh.material);
    item.mesh.material = mat;
    item.mesh.userData.dracosBaseMaterial = mat;
  }

  const cmScale = SHIRT_REF_CHEST_CM / chestWidth;
  return {
    kind: 'shirt',
    printableWidth,
    printableHeight,
    aspectRatio,
    displayWidthCm: Number((printableWidth * cmScale).toFixed(1)),
    displayHeightCm: Number((printableHeight * cmScale).toFixed(1)),
    usesStandardUvFlipY: true,
  };
}

function prepareGenericPrintZone(root: THREE.Group): DetectedPrintZone {
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const width = Math.max(size.x, 0.001);
  const height = Math.max(size.y, 0.001);
  const aspectRatio = width / height;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = cloneMaterialPreservingFinish(mesh.material, 0.55);
    disposeMaterialSet(mesh.material);
    mesh.material = mat;
    mesh.userData.dracosPrintMaterial = mat;
    mesh.userData.dracosBaseMaterial = mat;
  });

  const cmScale = 10.0 / Math.max(width, height);
  return {
    kind: 'generic',
    printableWidth: width,
    printableHeight: height,
    aspectRatio,
    displayWidthCm: Number((width * cmScale).toFixed(1)),
    displayHeightCm: Number((height * cmScale).toFixed(1)),
    usesStandardUvFlipY: false,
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
