# Dracos — Architecture

Offline-first Android app for a printing business. Google Drive folder structure drives navigation; design images are cached locally and previewed on 3D product models.

## Layer diagram

```mermaid
flowchart TB
    subgraph presentation [Presentation — Compose + MVVM]
        UI[CatalogScreen / ProductDetailScreen]
        VM[CatalogViewModel / ProductDetailViewModel]
        NAV[DracosNavHost]
        GL[Product3DPreview — Filament]
    end

    subgraph domain [Domain]
        MODELS[CatalogNode / ProductItem]
        REPO_IF[CatalogRepository / SyncRepository]
        IDGEN[ProductIdGenerator]
    end

    subgraph data [Data]
        CAT_REPO[CatalogRepositoryImpl]
        SYNC_REPO[SyncRepositoryImpl]
        SYNC_ENG[SyncEngine]
        DRIVE[GoogleDriveRemoteDataSource]
        ROOM[(Room DB)]
        FS[DesignFileStorage]
        WM[SyncWorker — WorkManager]
    end

    UI --> VM --> REPO_IF
    NAV --> UI
    ProductDetailScreen --> GL
    REPO_IF --> CAT_REPO & SYNC_REPO
    CAT_REPO --> ROOM
    SYNC_REPO --> SYNC_ENG --> DRIVE & ROOM & FS
    WM --> SYNC_ENG
    SYNC_ENG --> IDGEN
```

## Offline-first data flow

```mermaid
sequenceDiagram
    participant UI
    participant Room
    participant SyncEngine
    participant Drive as Google Drive REST
    participant Disk as /designs/

    UI->>Room: observe folders + products (Flow)
    Room-->>UI: cached data immediately

    Note over UI,Drive: User online or WorkManager tick
    UI->>SyncEngine: syncIncremental()
    alt First sync (no change token)
        SyncEngine->>Drive: files.list (paginated tree crawl)
    else Incremental
        SyncEngine->>Drive: changes.list(since token)
    end
    Drive-->>SyncEngine: new / updated / removed metadata
    SyncEngine->>Room: upsert nodes + products
    SyncEngine->>Drive: download changed files only
    Drive-->>Disk: image bytes
    SyncEngine->>Room: update localPath, CACHED
    Room-->>UI: Flow emits updated rows
```

## Folder → navigation mapping

Drive hierarchy is stored flat in Room with `parentDriveId` links. Compose navigation pushes one screen per folder; depth is unlimited.

```
Drive                          App navigation
─────────────────────────────────────────────
/Print Designs/                Root → observe parentDriveId IS NULL
  Cups/                        Tap → Folder(driveId)
    Summer/                    Tap → Folder(driveId)
      floral.png               Product grid in that folder
```

## Unique product ID algorithm

Implemented in `ProductIdGenerator`:

| Input | Rule | Example |
|-------|------|---------|
| Folder segments | First `DIR_PREFIX_LENGTH` chars per token in each segment (default 3), uppercase, tokens joined with `-`; each directory is its own `-`-separated part | `Promotional/Cups/Summer` → `PRO`, `CUP`, `SUM` |
| File name | Base name without extension; split on `_`, `-`, space, `.`; tokens joined with `-`, uppercase | `floral_design.png` → `FLORAL-DESIGN` |
| Full path | SHA-256 hex, first 8 chars | path hash → `a3f91c2b` |

**Result:** `PRO-CUP-SUM-FLORAL-DESIGN-A3F91C2B`

Properties:
- Deterministic across devices and sync cycles
- Collision-resistant via path hash suffix
- Human-readable prefix from folder structure and file name for support/debug

## Incremental sync algorithm

### Metadata sync

1. Read `SyncStateEntity.driveChangeToken` from Room.
2. **Cold start:** Paginated BFS under `DRIVE_ROOT_FOLDER_ID` → build folder tree → upsert all nodes/products.
3. **Warm sync:** `changes.list(pageToken)` → apply deltas:
   - `removed` → delete Room row + local file
   - folder → upsert `CatalogNodeEntity`
   - image + newer `modifiedTime` → upsert + enqueue download
4. Store new `startPageToken` from Changes API.

### File download (delta only)

For each product row:

```
if local.modifiedTime >= remote.modifiedTime && local.localPath exists
    skip download
else
    enqueue SyncQueueEntity(DOWNLOAD)
```

Worker processes queue in batches (10–20 files), updates `downloadState`.

### Deletion hygiene

- Remote file absent from active set → `deleteNotIn(activeIds)`
- Orphan files on disk → `DesignFileStorage.deleteOrphans(validPaths)` (call after full sync)

## Local storage layout

```
/Android/data/com.dracos/files/
├── designs/
│   └── {pathHash}/
│       └── sanitized_file_name.png
└── thumbnails/
    └── {productId}.jpg
```

Room holds authoritative metadata; disk paths are references only.

## Error handling & retry

| Layer | Strategy |
|-------|----------|
| **SyncWorker** | WorkManager exponential backoff (30s base), max 8 attempts; requires `NetworkType.CONNECTED` |
| **Download queue** | Per-file retry count in `sync_queue`; after 5 failures → `DownloadState.FAILED` |
| **UI pull-to-sync** | `CatalogViewModel` retries up to 3 times with capped delay via `computeRetryDelayMs()` |
| **Auth** | Fail fast if token missing; UI should launch Google Sign-In |
| **Offline** | All reads from Room; sync no-ops until network returns |

Non-retryable: 404 on deleted file → dequeue and remove metadata.

## Performance (100+ images)

1. **Room indexes** on `parentFolderDriveId`, `modifiedTime`, `driveFileId`.
2. **Lazy grids** with `GridCells.Adaptive(140.dp)` — only visible cells composed.
3. **Coil** disk cache for thumbnails; generate downsized thumbs on download (future: add `ThumbnailGenerator`).
4. **Paginated Drive API** — 1000 items per page.
5. **Batch downloads** in worker, not on main thread.
6. **Flow + `WhileSubscribed(5000)`** — stop DB observers when screen backgrounded.
7. **Incremental sync** — metadata diff before any binary transfer.
8. **Separate change token** — avoid full tree crawl after first sync.

### Recommended improvements

- Add `thumbnailLink` download from Drive API for instant grid preview before full file sync
- Use `Paging 3` for folders with 500+ designs
- Cache rendered Filament textures in LRU keyed by `productId`
- Store folder `driveId → path` in Room to fix incremental path resolution (currently simplified)
- Enable Drive push notifications (Channels API) to trigger immediate sync instead of 15-min periodic only

## Google Drive setup

1. Create GCP project → enable **Google Drive API**.
2. Create OAuth 2.0 Android client (package `com.dracos`, SHA-1 from debug keystore).
3. Share your designs folder with the service account or sign in as owner.
4. Copy `.env.example` to `.env` and set the root folder ID:

```properties
DRIVE_ROOT_FOLDER_ID=your_folder_id_here
```

5. Sign in on first launch with scope `drive.readonly`.

## 3D preview (Filament)

- Sceneform is deprecated; this project uses **Filament + gltfio**.
- GLB models in `assets/models/` with UV-mapped print area.
- `TextureMapper` sets `baseColorMap` on material index 0.
- `ProductType.fromPath()` picks model from folder name (`/cups/` → cup.glb).

## Module map

```
app/src/main/java/com/dracos/
├── domain/          models, repository interfaces, ProductIdGenerator
├── data/
│   ├── local/       Room, DesignFileStorage
│   ├── remote/      Retrofit Drive API
│   ├── sync/        SyncEngine, SyncWorker
│   ├── auth/        Google Sign-In
│   └── repository/  impls
├── presentation/    Compose UI, ViewModels, Filament preview
└── di/              Hilt modules
```

## Build & run

Open the project in Android Studio Ladybug+. Sync Gradle, add `local.properties` SDK path, copy `.env.example` to `.env` with your Drive folder ID, add GLB assets, run on API 26+ device.
