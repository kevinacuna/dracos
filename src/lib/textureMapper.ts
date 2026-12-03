import * as THREE from 'three';
import type {
  DesignPlacement,
  DetectedPrintZone,
  PrintSurfaceInfo,
} from './modelPrintArea';

export type BaseColorMode = 'auto' | 'white' | 'black';

export interface ActiveDesignSurface {
  image: HTMLImageElement;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  zoneKind: DetectedPrintZone['kind'];
  surface: PrintSurfaceInfo;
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

  if (opaqueCount < samples.length * 0.65) {
    return null;
  }

  const rMean = rSum / opaqueCount;
  const gMean = gSum / opaqueCount;
  const bMean = bSum / opaqueCount;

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

function getSafePadding(
  zoneKind: DetectedPrintZone['kind'],
  canvasW: number,
  canvasH: number,
): { padX: number; padY: number } {
  return {
    padX:
      zoneKind === 'shirt'
        ? Math.round(canvasW * 0.03)
        : Math.round(canvasW * 0.015),
    padY:
      zoneKind === 'shirt'
        ? Math.round(canvasH * 0.03)
        : Math.round(canvasH * 0.02),
  };
}

export function redrawDesignSurface(
  active: ActiveDesignSurface,
  placement: DesignPlacement,
): DesignPlacement {
  const { canvas, image, zoneKind, baseColorHex, texture } = active;
  const ctx = canvas.getContext('2d');
  if (!ctx) return placement;

  const canvasW = canvas.width;
  const canvasH = canvas.height;
  ctx.fillStyle = baseColorHex;
  ctx.fillRect(0, 0, canvasW, canvasH);

  const { padX, padY } = getSafePadding(zoneKind, canvasW, canvasH);
  const maxAvailW = Math.max(1, canvasW - padX * 2);
  const maxAvailH = Math.max(1, canvasH - padY * 2);

  const boxScale = THREE.MathUtils.clamp(placement.boxScale, 0.2, 1.0);
  const boxW = maxAvailW * boxScale;
  const boxH = maxAvailH * boxScale;

  const srcW = Math.max(1, image.naturalWidth || image.width);
  const srcH = Math.max(1, image.naturalHeight || image.height);
  const fitScale = Math.min(boxW / srcW, boxH / srcH);
  const drawW = Math.max(1, Math.round(srcW * fitScale));
  const drawH = Math.max(1, Math.round(srcH * fitScale));

  const halfNormW = drawW / (2 * canvasW);
  const halfNormH = drawH / (2 * canvasH);
  const minU = padX / canvasW + halfNormW;
  const maxU = 1 - padX / canvasW - halfNormW;
  const minV = padY / canvasH + halfNormH;
  const maxV = 1 - padY / canvasH - halfNormH;

  const clampedU =
    minU <= maxU ? THREE.MathUtils.clamp(placement.centerU, minU, maxU) : 0.5;
  const clampedV =
    minV <= maxV ? THREE.MathUtils.clamp(placement.centerV, minV, maxV) : 0.5;

  const drawX = Math.round(clampedU * canvasW - drawW / 2);
  const drawY = Math.round((1 - clampedV) * canvasH - drawH / 2);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, drawX, drawY, drawW, drawH);

  texture.needsUpdate = true;

  return {
    centerU: clampedU,
    centerV: clampedV,
    boxScale,
  };
}

export async function createActiveDesignSurface(
  imageUrl: string,
  zoneKind: DetectedPrintZone['kind'],
  surface: PrintSurfaceInfo,
  baseMode: BaseColorMode,
  placement: DesignPlacement,
  maxAnisotropy: number,
): Promise<{ surfaceData: ActiveDesignSurface; clampedPlacement: DesignPlacement }> {
  const img = await loadHtmlImage(imageUrl);
  const baseColorHex = resolveBaseColorHex(img, baseMode);

  const aspect = Math.max(0.35, Math.min(3.5, surface.aspectRatio));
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

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = surface.usesStandardUvFlipY;
  texture.anisotropy = Math.max(1, Math.min(maxAnisotropy, 16));
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;

  const surfaceData: ActiveDesignSurface = {
    image: img,
    canvas,
    texture,
    zoneKind,
    surface,
    baseColorHex,
    imageWidth: img.naturalWidth || img.width,
    imageHeight: img.naturalHeight || img.height,
  };

  const clampedPlacement = redrawDesignSurface(surfaceData, placement);
  return { surfaceData, clampedPlacement };
}
