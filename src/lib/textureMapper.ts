import * as THREE from 'three';

const MUG_TEXTURE_SIZE = 1024;
// Matches TextureMapper.kt & cup.glb outer-wall UV island
const MUG_PRINT_U_MIN = 0.55;
const MUG_PRINT_U_MAX = 0.90;
const MUG_PRINT_V_MIN = 0.10;
const MUG_PRINT_V_MAX = 0.65;
const MUG_MIRROR_HORIZONTAL = true;

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Unable to load design image: ${src}`));
    img.src = src;
  });
}

export function composeMugAtlasCanvas(design: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = MUG_TEXTURE_SIZE;
  canvas.height = MUG_TEXTURE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, MUG_TEXTURE_SIZE, MUG_TEXTURE_SIZE);

  const islandLeft = Math.round(MUG_PRINT_U_MIN * MUG_TEXTURE_SIZE);
  const islandTop = Math.round(MUG_PRINT_V_MIN * MUG_TEXTURE_SIZE);
  const islandRight = Math.round(MUG_PRINT_U_MAX * MUG_TEXTURE_SIZE);
  const islandBottom = Math.round(MUG_PRINT_V_MAX * MUG_TEXTURE_SIZE);

  const maxWidth = Math.max(1, islandRight - islandLeft);
  const maxHeight = Math.max(1, islandBottom - islandTop);

  const srcW = Math.max(1, design.naturalWidth || design.width);
  const srcH = Math.max(1, design.naturalHeight || design.height);
  const scale = Math.min(maxWidth / srcW, maxHeight / srcH);
  const scaledW = Math.max(1, Math.round(srcW * scale));
  const scaledH = Math.max(1, Math.round(srcH * scale));

  const centerX = islandLeft + maxWidth / 2;
  const centerY = islandTop + maxHeight / 2;
  const drawLeft = Math.round(centerX - scaledW / 2);
  const drawTop = Math.round(centerY - scaledH / 2);

  ctx.save();
  ctx.beginPath();
  ctx.rect(islandLeft, islandTop, maxWidth, maxHeight);
  ctx.clip();

  if (MUG_MIRROR_HORIZONTAL) {
    ctx.translate(drawLeft + scaledW, drawTop);
    ctx.scale(-1, 1);
    ctx.drawImage(design, 0, 0, scaledW, scaledH);
  } else {
    ctx.drawImage(design, drawLeft, drawTop, scaledW, scaledH);
  }

  ctx.restore();
  return canvas;
}

export async function createProductTexture(
  imageUrl: string,
  useMugLayout: boolean,
  maxAnisotropy: number,
): Promise<THREE.Texture> {
  const img = await loadHtmlImage(imageUrl);
  let texture: THREE.Texture;

  if (useMugLayout) {
    const atlasCanvas = composeMugAtlasCanvas(img);
    texture = new THREE.CanvasTexture(atlasCanvas);
  } else {
    texture = new THREE.Texture(img);
  }

  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false; // glTF 2.0 UV convention
  texture.anisotropy = Math.max(1, Math.min(maxAnisotropy, 16));
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}
