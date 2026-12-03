# 3D Models

## Google Drive folder layout

```
SUBLIMACION/                 <- DRIVE_ROOT_FOLDER_ID in .env
├── TAZAS/                   <- category folder (maps to cup.glb)
│   ├── model.glb            <- optional: overrides bundled model for TAZAS
│   └── Summer/              <- subfolder (navigation only)
│       └── design.png       <- printable design (synced as product)
├── CAMISAS/                 <- maps to shirt.glb
└── OTROS/                   <- maps to generic.glb
```

Rules:
- **Category folders** are direct children of the root folder.
- **Subfolders** can nest to any depth for organization.
- **Image files** (`image/png`, `image/jpeg`, etc.) in leaf folders appear as designs.
- **Optional `model.glb`** in a category folder overrides the bundled default for all designs in that category.

## Bundled models (shipped in the APK)

Place GLB models here:
- `cup.glb` — mugs, tazas
- `shirt.glb` — camisas, shirts
- `generic.glb` — fallback for unknown categories
- `pencil.glb` — optional

Folder name to model mapping is configured in `manifest.json`:

```json
{
  "TAZAS": "models/cup.glb",
  "CAMISAS": "models/shirt.glb",
  "OTROS": "models/generic.glb"
}
```

Add new category names to `manifest.json` without changing Kotlin code.

## Model resolution order

1. Synced `model.glb` from the product's category folder on Drive
2. Bundled asset from `manifest.json` (first path segment, e.g. `TAZAS`)
3. Fallback: `models/generic.glb`

## GLB export requirements (Blender / glTF)

- Export as **glTF 2.0 Binary (.glb)**
- UV-unwrap the printable surface area
- Material index 0 must expose a **`baseColorMap`** parameter (glTF standard)
- The app applies the downloaded design PNG as `baseColorMap` via Filament

## Syncing Drive overrides

1. Upload `model.glb` to a category folder (e.g. `TAZAS/model.glb`)
2. Tap **Sync** in the app
3. The model is cached locally and used for all designs under that category
