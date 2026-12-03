import type {
  CatalogNode,
  DriveFolderCandidate,
  ProductItem,
} from '../types/dracos';
import {
  generateProductId,
  loadModelManifest,
  normalizeDriveFolderId,
  productTypeFromPath,
  resolveModelAssetFromPath,
} from './productUtils';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const MIME_FOLDER = 'application/vnd.google-apps.folder';
const CATEGORY_MODEL_NAME = 'model.glb';
const FIELDS_LIST =
  'nextPageToken,files(id,name,mimeType,modifiedTime,parents,trashed,thumbnailLink)';
const FIELDS_SINGLE = 'id,name,mimeType,modifiedTime,parents,trashed,driveId';

interface DriveFileDto {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  parents?: string[];
  trashed?: boolean;
  thumbnailLink?: string;
  driveId?: string;
}

interface DriveFileListDto {
  files?: DriveFileDto[];
  nextPageToken?: string;
}

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Your Google Drive session expired. Please sign in again.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

async function driveFetch<T>(
  accessToken: string,
  path: string,
  params?: Record<string, string>,
): Promise<T> {
  const url = new URL(`${DRIVE_API_BASE}${path}`);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }
  }
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    throw new DriveAuthExpiredError();
  }
  if (!res.ok) {
    let message = `Google Drive request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) {
        message = errBody.error.message;
      }
    } catch {
      // Ignore parse error
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export async function listTopLevelDriveFolders(
  accessToken: string,
): Promise<DriveFolderCandidate[]> {
  const data = await driveFetch<DriveFileListDto>(accessToken, '/files', {
    q: `mimeType = '${MIME_FOLDER}' and trashed = false and 'root' in parents`,
    fields: 'files(id,name,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '40',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  return (data.files ?? []).map((f) => ({
    id: f.id,
    name: f.name,
    modifiedTime: f.modifiedTime,
  }));
}

export async function searchDriveFolders(
  accessToken: string,
  query: string,
): Promise<DriveFolderCandidate[]> {
  const clean = query.replace(/'/g, "\\'").trim();
  const q = clean
    ? `mimeType = '${MIME_FOLDER}' and trashed = false and name contains '${clean}'`
    : `mimeType = '${MIME_FOLDER}' and trashed = false`;
  const data = await driveFetch<DriveFileListDto>(accessToken, '/files', {
    q,
    fields: 'files(id,name,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '30',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  return (data.files ?? []).map((f) => ({
    id: f.id,
    name: f.name,
    modifiedTime: f.modifiedTime,
  }));
}

async function paginateFolderChildren(
  accessToken: string,
  folderId: string,
): Promise<DriveFileDto[]> {
  const all: DriveFileDto[] = [];
  let pageToken: string | undefined;
  do {
    const params: Record<string, string> = {
      q: `'${folderId}' in parents and trashed = false`,
      fields: FIELDS_LIST,
      pageSize: '1000',
      corpora: 'user',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    };
    if (pageToken) {
      params.pageToken = pageToken;
    }
    const page = await driveFetch<DriveFileListDto>(accessToken, '/files', params);
    if (page.files) {
      all.push(...page.files);
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return all;
}

export interface DriveSyncSnapshot {
  rootFolderName: string;
  rootFolderId: string;
  nodes: CatalogNode[];
  products: ProductItem[];
}

export async function syncDriveCatalog(
  accessToken: string,
  rawFolderIdOrUrl: string,
  onProgress?: (detail: string) => void,
): Promise<DriveSyncSnapshot> {
  const rootFolderId = normalizeDriveFolderId(rawFolderIdOrUrl);
  if (!rootFolderId) {
    throw new Error('Enter a valid Google Drive folder ID or folder URL.');
  }

  onProgress?.('Verifying root folder...');
  const rootMeta = await driveFetch<DriveFileDto>(
    accessToken,
    `/files/${encodeURIComponent(rootFolderId)}`,
    {
      fields: FIELDS_SINGLE,
      supportsAllDrives: 'true',
    },
  );
  if (rootMeta.mimeType !== MIME_FOLDER) {
    throw new Error('The selected Drive item is a file, not a folder.');
  }
  if (rootMeta.trashed) {
    throw new Error('The selected Drive root folder is in the trash.');
  }

  const manifest = await loadModelManifest();

  // BFS folder tree crawl matching GoogleDriveRemoteDataSource.fetchAllUnderRoot
  const visited = new Set<string>();
  const frontier: Array<{ id: string; depth: number; segments: string[] }> = [
    { id: rootFolderId, depth: -1, segments: [] },
  ];

  const folderMap = new Map<string, CatalogNode>();
  const folderSegments = new Map<string, string[]>();
  const rawImages: Array<{ file: DriveFileDto; segments: string[]; folderId: string }> = [];
  const categoryModels = new Map<string, string>(); // folderId -> model.glb fileId

  while (frontier.length > 0) {
    const current = frontier.shift()!;
    if (visited.has(current.id)) continue;
    visited.add(current.id);

    onProgress?.(
      current.segments.length > 0
        ? `Scanning ${current.segments.join(' / ')}...`
        : `Scanning ${rootMeta.name}...`,
    );

    const children = await paginateFolderChildren(accessToken, current.id);
    let directChildFolders = 0;
    let directImages = 0;

    for (const child of children) {
      if (child.trashed) continue;
      if (child.mimeType === MIME_FOLDER) {
        directChildFolders++;
        const nextSegments = [...current.segments, child.name];
        const parentId = current.id === rootFolderId ? null : current.id;
        folderSegments.set(child.id, nextSegments);
        folderMap.set(child.id, {
          id: child.id,
          driveId: child.id,
          name: child.name,
          parentId,
          depth: current.depth + 1,
          path: nextSegments.join('/'),
          modifiedTime: child.modifiedTime ? Date.parse(child.modifiedTime) : Date.now(),
          childCount: 0,
          productCount: 0,
          modelFileId: null,
        });
        frontier.push({
          id: child.id,
          depth: current.depth + 1,
          segments: nextSegments,
        });
      } else if (child.name.toLowerCase() === CATEGORY_MODEL_NAME) {
        categoryModels.set(current.id, child.id);
        const existingNode = folderMap.get(current.id);
        if (existingNode) {
          existingNode.modelFileId = child.id;
        }
      } else if (child.mimeType.startsWith('image/')) {
        directImages++;
        rawImages.push({
          file: child,
          segments: current.segments,
          folderId: current.id,
        });
      }
    }

    const node = folderMap.get(current.id);
    if (node) {
      node.childCount = directChildFolders;
      node.productCount = directImages;
    }
  }

  onProgress?.(`Indexing ${rawImages.length} design(s)...`);

  // Resolve top-level category model override for any descendant product
  const resolveCategoryModelId = (folderId: string): string | null => {
    let cursor: string | null = folderId;
    while (cursor && cursor !== rootFolderId) {
      const directModel = categoryModels.get(cursor);
      if (directModel) return directModel;
      const node = folderMap.get(cursor);
      cursor = node?.parentId ?? null;
    }
    return categoryModels.get(rootFolderId) ?? null;
  };

  const products: ProductItem[] = await Promise.all(
    rawImages.map(async ({ file, segments, folderId }) => {
      const fullPath = [...segments, file.name].join('/');
      const id = await generateProductId(segments, file.name);
      return {
        id,
        driveFileId: file.id,
        name: file.name,
        parentFolderId: folderId === rootFolderId ? 'ROOT' : folderId,
        fullPath,
        mimeType: file.mimeType,
        modifiedTime: file.modifiedTime ? Date.parse(file.modifiedTime) : Date.now(),
        imageUrl: null,
        thumbnailUrl: file.thumbnailLink ?? null,
        downloadState: 'PENDING',
        productType: productTypeFromPath(fullPath),
        modelAsset: resolveModelAssetFromPath(fullPath, manifest),
        modelDriveFileId: resolveCategoryModelId(folderId),
        source: 'drive',
      };
    }),
  );

  const nodes = Array.from(folderMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  return {
    rootFolderName: rootMeta.name,
    rootFolderId,
    nodes,
    products: products.sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export async function downloadDriveFileAsObjectUrl(
  accessToken: string,
  fileId: string,
): Promise<string> {
  const res = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (res.status === 401) {
    throw new DriveAuthExpiredError();
  }
  if (!res.ok) {
    throw new Error(`Failed to download Drive file (${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
