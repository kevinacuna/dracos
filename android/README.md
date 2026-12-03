# Dracos

Offline-first Android catalog for printable designs synced from Google Drive.

## Test the app in Android Studio (step by step)

### 1. Install Android Studio

1. Download [Android Studio](https://developer.android.com/studio) and install it.
2. Open **SDK Manager** (welcome screen or **Settings → Languages & Frameworks → Android SDK**).
3. Install:
   - **Android SDK Platform 35**
   - **Android SDK Build-Tools** (latest)
   - **Android Emulator**
   - A system image with **Google Play** (e.g. Pixel 8, API 35, Google Play)

### 2. Open the project

1. **File → Open** → select this `dracos` folder.
2. Wait for **Gradle Sync** to finish (Android Studio creates `local.properties` and the Gradle wrapper if missing).
3. If sync fails with `DRIVE_ROOT_FOLDER_ID is not set`, complete step 3 below and sync again.

### 3. Configure environment (`.env`)

```powershell
# Windows PowerShell — run from project root
Copy-Item .env.example .env
```

Edit `.env`:

```properties
DRIVE_ROOT_FOLDER_ID=your_google_drive_folder_id
```

Get the ID from your Drive folder URL:

`https://drive.google.com/drive/folders/PASTE_ID_HERE`

Then **File → Sync Project with Gradle Files**.

### 4. Google Cloud & OAuth

1. [Google Cloud Console](https://console.cloud.google.com/) → create or select a project.
2. Enable **Google Drive API**.
3. Configure **OAuth consent screen** (External is fine for testing).
4. **Credentials → Create credentials → OAuth client ID → Android**:
   - Package name: `com.dracos`
   - SHA-1 fingerprint:

```powershell
.\scripts\get-debug-sha1.ps1
```

Copy the **SHA-1** line into the Android OAuth client.

> **Note:** This app uses an **Android** OAuth client (package + SHA-1). You do **not** need `client_secret_*.json` in the APK. Keep that file local only; it is gitignored.

### 5. Prepare Google Drive content

Use the same Google account you will sign in with on the emulator/device.

```
Your Root Folder/
├── Cups/
│   └── Summer/
│       └── test_design.png
├── Shirts/
└── Pencils/
```

Folder names drive navigation and 3D model selection (`Cups` → cup model).

**Design image dimensions:** Upload printable designs at **348 × 389 px**, or any proportional scale of those dimensions (e.g. 696 × 778 px). Keep the same aspect ratio so previews map correctly onto the 3D models.

### 6. (Optional) 3D preview models

Add GLB files under `app/src/main/assets/models/`:

- `cup.glb`, `shirt.glb`, `pencil.glb`, `generic.glb`

Without them, product detail still shows the **2D design image** after download; the 3D area shows a helpful placeholder.

### 7. Create and start an emulator

1. **Device Manager** (phone icon in toolbar).
2. **Create Virtual Device** → Pixel 8 (or similar).
3. Pick a **Google Play** system image (API 34+).
4. Finish → click **Play** to start the emulator.

### 8. Run the app

1. Select the emulator in the device dropdown.
2. Click **Run** ▶ (or `Shift+F10`).
3. First launch flow:
   - **Sign in with Google** → choose your account.
   - Grant **Google Drive** read access when prompted.
   - Catalog opens and sync starts automatically.
4. Test:
   - Tap **Categories** (folders) to navigate.
   - Open a folder with images → **Designs** grid appears.
   - Tap a design → detail screen (2D image + optional 3D).
   - Tap **Refresh** (top bar) to sync again.

### 9. Troubleshooting

| Problem | Fix |
|---------|-----|
| Gradle sync: `DRIVE_ROOT_FOLDER_ID is not set` | Create `.env` from `.env.example` and sync again |
| `SDK location not found` | Open project in Android Studio once (creates `local.properties`) |
| Sign-in fails / `DEVELOPER_ERROR` | SHA-1 mismatch — rerun `.\scripts\get-debug-sha1.ps1` and update OAuth client |
| Empty catalog after sign-in | Same Google account must own the Drive folder; check folder ID in `.env` |
| Sync error snackbar | Tap refresh; confirm Drive API enabled and folder has images |
| 3D area shows placeholder | Add matching `.glb` to `assets/models/` (optional) |

### 10. Run unit tests (optional)

In Android Studio, open `app/src/test/java/com/dracos/domain/util/ProductIdGeneratorTest.kt` → right-click → **Run**.

Or after Gradle wrapper exists:

```powershell
.\gradlew test
```

---

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DRIVE_ROOT_FOLDER_ID` | Yes | Root folder ID in Google Drive |

Loaded from `.env` at Gradle sync → baked into `BuildConfig`. `.env` is gitignored.

## Stack

- Kotlin, Jetpack Compose, MVVM, Clean Architecture
- Room, WorkManager, Hilt
- Google Sign-In + Drive REST API v3 (readonly)
- Filament 3D + glTF models

## Drive folder layout example

```
Print Designs/
├── Cups/
│   ├── Summer/
│   │   ├── floral_design.png
│   │   └── beach_logo.png
│   └── Winter/
├── Shirts/
│   └── Corporate/
└── Pencils/
    └── School/
```

Navigation and product IDs are derived automatically from this structure.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for sync algorithm and module map.
