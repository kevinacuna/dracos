import type { ProductType } from '../types/dracos';

const TOKEN_SPLIT = /[_\-\s.]+/;
const UNSAFE_CHARS = /[\\/:*?"<>|]+/g;
const DIR_PREFIX_LENGTH = 3;
const PATH_HASH_LENGTH = 8;

const DEFAULT_MANIFEST: Record<string, string> = {
  TAZAS: '/models/cup.glb',
  TAZA: '/models/cup.glb',
  CUPS: '/models/cup.glb',
  CUP: '/models/cup.glb',
  CAMISAS: '/models/shirt.glb',
  CAMISA: '/models/shirt.glb',
  SHIRTS: '/models/shirt.glb',
  SHIRT: '/models/shirt.glb',
  LAPICES: '/models/generic.glb',
  LAPIZ: '/models/generic.glb',
  PENCILS: '/models/generic.glb',
  PENCIL: '/models/generic.glb',
  OTROS: '/models/generic.glb',
};

export const DEFAULT_MODEL_ASSET = '/models/generic.glb';

export function normalizeDriveFolderId(raw: string): string {
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return '';
  const marker = '/folders/';
  const idx = trimmed.indexOf(marker);
  if (idx >= 0) {
    return trimmed
      .slice(idx + marker.length)
      .split('?')[0]
      .split('/')[0]
      .trim();
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const url = new URL(trimmed);
      const idParam = url.searchParams.get('id');
      if (idParam) return idParam.trim();
    } catch {
      return '';
    }
    return '';
  }
  return trimmed;
}

export function productTypeFromPath(fullPath: string): ProductType {
  const lower = `/${fullPath.toLowerCase()}`;
  if (
    lower.includes('/cups') ||
    lower.includes('/cup') ||
    lower.includes('/tazas') ||
    lower.includes('/taza')
  ) {
    return 'CUP';
  }
  if (
    lower.includes('/shirts') ||
    lower.includes('/shirt') ||
    lower.includes('/camisas') ||
    lower.includes('/camisa')
  ) {
    return 'SHIRT';
  }
  if (
    lower.includes('/pencils') ||
    lower.includes('/pencil') ||
    lower.includes('/lapices') ||
    lower.includes('/lapiz')
  ) {
    return 'PENCIL';
  }
  return 'GENERIC';
}

export function resolveModelAssetFromPath(
  fullPath: string,
  manifest: Record<string, string> = DEFAULT_MANIFEST,
): string {
  const category = fullPath
    .split('/')
    .find((s) => s.trim().length > 0)
    ?.toUpperCase();
  if (!category) return DEFAULT_MODEL_ASSET;
  const matched = manifest[category];
  if (!matched) return DEFAULT_MODEL_ASSET;
  return matched.startsWith('/') ? matched : `/${matched}`;
}

export function usesMugLayout(modelPath: string, productType: ProductType): boolean {
  const fileName = modelPath.split('/').pop() ?? '';
  return (
    productType === 'CUP' ||
    fileName === 'cup.glb' ||
    fileName === 'generic.glb'
  );
}

function folderPrefix(segment: string): string {
  return segment
    .trim()
    .split(TOKEN_SPLIT)
    .filter((t) => t.length > 0)
    .map((t) => t.slice(0, DIR_PREFIX_LENGTH).toUpperCase())
    .join('-');
}

function sanitizeFileBase(fileName: string): string {
  const dotIdx = fileName.lastIndexOf('.');
  const base = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
  return base
    .split(TOKEN_SPLIT)
    .filter((t) => t.length > 0)
    .map((t) => t.replace(UNSAFE_CHARS, '').toUpperCase())
    .join('-');
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function generateProductId(
  folderPathSegments: string[],
  fileName: string,
): Promise<string> {
  const prefixes = folderPathSegments
    .filter((s) => s.trim().length > 0)
    .map((s) => folderPrefix(s));
  const fileBase = sanitizeFileBase(fileName);
  const fullPath = [...folderPathSegments, fileName].join('/');
  const pathHash = (await sha256Hex(fullPath)).slice(0, PATH_HASH_LENGTH);
  const parts = [
    ...(prefixes.length === 0 ? ['X'] : prefixes),
    fileBase || 'X',
    pathHash,
  ];
  return parts.join('-').toUpperCase();
}

export async function loadModelManifest(): Promise<Record<string, string>> {
  try {
    const res = await fetch('/models/manifest.json');
    if (!res.ok) return DEFAULT_MANIFEST;
    const raw = (await res.json()) as Record<string, string>;
    const normalized: Record<string, string> = {};
    for (const [key, val] of Object.entries(raw)) {
      normalized[key.toUpperCase()] = val.startsWith('/') ? val : `/${val}`;
    }
    return { ...DEFAULT_MANIFEST, ...normalized };
  } catch {
    return DEFAULT_MANIFEST;
  }
}
