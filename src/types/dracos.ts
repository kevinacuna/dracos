export type ProductType = 'CUP' | 'SHIRT' | 'PENCIL' | 'GENERIC';

export type DownloadState = 'PENDING' | 'DOWNLOADING' | 'CACHED' | 'FAILED';

export type CatalogSource = 'sample' | 'drive';

export interface CatalogNode {
  id: string;
  driveId: string;
  name: string;
  parentId: string | null;
  depth: number;
  path: string;
  modifiedTime: number;
  childCount: number;
  productCount: number;
  modelFileId?: string | null;
}

export interface ProductItem {
  id: string;
  driveFileId: string;
  name: string;
  parentFolderId: string;
  fullPath: string;
  mimeType: string;
  modifiedTime: number;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  downloadState: DownloadState;
  productType: ProductType;
  modelAsset: string;
  modelDriveFileId?: string | null;
  source: CatalogSource;
}

export interface SyncError {
  driveFileId: string | null;
  message: string;
  retryable: boolean;
}

export interface SyncResult {
  added: number;
  updated: number;
  deleted: number;
  errors: SyncError[];
  timestamp: number;
}

export type SyncStatus =
  | { kind: 'idle' }
  | { kind: 'syncing'; detail?: string }
  | { kind: 'success'; result: SyncResult }
  | { kind: 'info'; message: string }
  | { kind: 'error'; message: string };

export interface DriveFolderCandidate {
  id: string;
  name: string;
  modifiedTime?: string;
}
