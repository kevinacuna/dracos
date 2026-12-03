import * as THREE from 'three';
import type { DetectedPrintZone } from './modelPrintArea';

export type BaseColorMode = 'auto' | 'white' | 'black';

export interface PreparedProductTexture {
  texture: THREE.Texture;
  baseColorHex: string;
  imageWidth: number;
  imageHeight: number;
}

const WHITE_HEX = '#ffffff';
const BLACK_HEX = '#14171c';

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Unable to load design image: ${src}`));
    img.src = src;
  });
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');
}

export function detectImageEdgeColor(design: HTMLImageElement): string | null {
  const sampleSize = 48;
  const canvas = document.createElement('canvas');
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, sampleSize, sampleSize);
  ctx.drawImage(design, 0, 0, sampleSize, sampleSize);

  const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;
  const samples: Array<[number, number, number, number]> = [];

  for (let i = 0; i < sampleSize; i++) {
    const coords: Array<[number, number]> = [
      [i, 0],
      [i, sampleSize - 1],
      [0, i],
      [sampleSize - 1, i],
    ];
    for (const [x, y] of coords) {
      const idx = (y * sampleSize + x) * 4;
      samples.push([data[idx], data[idx + 1], data[idx + 2], data[idx + 3]]);
    }
  }

  let opaqueCount = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  for (const [r, g, b, a] of samples) {
    if (a >= 210) {
      opaqueCount++;
      rSum += r;
      gSum += g;
      bSum += b;
    }
  }

  // Transparent border -> clean white garment/ceramic base
  if (opaqueCount < samples.length * 0.65) {
    return null;
  }

  const rMean = rSum / opaqueCount;
  const gMean = gSum / opaqueCount;
  const bMean = bSum / opaqueCount;

  // Check if border color is uniform enough to extend cleanly across the product body
  let maxDeviation = 0;
  for (const [r, g, b, a] of samples) {
    if (a < 210) continue;
    const dev = Math.max(
      Math.abs(r - rMean),
      Math.abs(g - gMean),
      Math.abs(b - bMean),
    );
    if (dev > maxDeviation) maxDeviation = dev;
  }

  if (maxDeviation > 36) {
    return null;
  }

  return `#${toHexByte(rMean)}${toHexByte(gMean)}${toHexByte(bMean)}`;
}

export function resolveBaseColorHex(
  design: HTMLImageElement,
  mode: BaseColorMode,
): string {
  if (mode === 'white') return WHITE_HEX;
  if (mode === 'black') return BLACK_HEX;
  return detectImageEdgeColor(design) ?? WHITE_HEX;
}

export function composeZonePrintCanvas(
  design: HTMLImageElement,
  zone: DetectedPrintZone,
  baseColorHex: string,
): HTMLCanvasElement {
  const aspect = Math.max(0.35, Math.min(3.5, zone.aspectRatio));
  let canvasW = 2048;
  let canvasH = 2048;

  if (aspect >= 1) {
    canvasW = 2048;
    canvasH = Math.max(512, Math.round(2048 / aspect));
  } else {
    canvasH = 2048;
    canvasW = Math.max(512, Math.round(2048 * aspect));
  }

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = baseColorHex;
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Leave a small safe border so edge-clamped UVs on border triangles stay seamless
  const padX = zone.kind === 'shirt' ? Math.round(canvasW * 0.035) : Math.round(canvasW * 0.015);
  const padY = zone.kind === 'shirt' ? Math.round(canvasH * 0.035) : Math.round(canvasH * 0.02);

  const availW = Math.max(1, canvasW - padX * 2);
  const availH = Math.max(1, canvasH - padY * 2);

  const srcW = Math.max(1, design.naturalWidth || design.width);
  const srcH = Math.max(1, design.naturalHeight || design.height);

  // Resize image proportionally (contain) inside the fixed detected 3D outer print zone
  const scale = Math.min(availW / srcW, availH / srcH);
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));
  const drawX = Math.round((canvasW - drawW) / 2);
  const drawY =
    zone.kind === 'shirt'
      ? Math.round(padY + (availH - drawH) * 0.18) // Slightly higher on upper chest
      : Math.round((canvasH - drawH) / 2);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(design, drawX, drawY, drawW, drawH);

  return canvas;
}

export async function createFittedProductTexture(
  imageUrl: string,
  zone: DetectedPrintZone,
  baseMode: BaseColorMode,
  maxAnisotropy: number,
): Promise<PreparedProductTexture> {
  const img = await loadHtmlImage(imageUrl);
  const baseColorHex = resolveBaseColorHex(img, baseMode);
  const canvas = composeZonePrintCanvas(img, zone, baseColorHex);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = zone.usesStandardUvFlipY;
  texture.anisotropy = Math.max(1, Math.min(maxAnisotropy, 16));
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  return {
    texture,
    baseColorHex,
    imageWidth: img.naturalWidth || img.width,
    imageHeight: img.naturalHeight || img.height,
  };
}
