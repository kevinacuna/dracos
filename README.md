# Dracos

Offline-first Android catalog for printable designs synced from Google Drive.

## Quick start

1. Open this folder in **Android Studio**.
2. Copy the environment template and set your Drive folder ID:

   ```powershell
   # Windows PowerShell
   Copy-Item .env.example .env
   ```

   ```bash
   # macOS / Linux / Git Bash
   cp .env.example .env
   ```

   Edit `.env`:
   ```properties
   DRIVE_ROOT_FOLDER_ID=your_google_drive_folder_id
   ```
3. Complete [Google Drive & OAuth setup](#google-drive--oauth-setup) below.
4. Add GLB models under `app/src/main/assets/models/` (see README there).
5. Create an emulator (or connect a device) and **Run** the app.
6. Tap **Sign in with Google**, grant Drive access, then browse the catalog.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for sync algorithm, ID generation, retry strategy, and performance notes.

## Run the app (step by step)

### 1. Install tools

- [Android Studio](https://developer.android.com/studio) (recent version)
- Android SDK **API 35** (installed via SDK Manager)
- Emulator system image with **Google Play** (for Google Sign-In)

### 2. Open and sync the project

1. **File → Open** → select this `dracos` folder.
2. Wait for Gradle sync. If it fails, create `.env` first (step 3) and sync again.

### 3. Configure `.env`

```properties
DRIVE_ROOT_FOLDER_ID=your_folder_id_here
```

Get the ID from your Drive folder URL: `https://drive.google.com/drive/folders/FOLDER_ID`

### 4. Prepare Google Drive content

Create a folder structure with at least one image file:

```
Your Root Folder/
└── Cups/
    └── Summer/
        └── test_design.png
```

Use the account you will sign in with on the device/emulator.

### 5. Google Cloud OAuth

See [Google Drive & OAuth setup](#google-drive--oauth-setup). Required: Drive API enabled, Android OAuth client for package `com.dracos` with your debug SHA-1.

### 6. (Optional) 3D models

Add GLB files to `app/src/main/assets/models/` (`cup.glb`, `shirt.glb`, `pencil.glb`, `generic.glb`) for the product detail 3D preview.

### 7. Run

1. **Device Manager** → create/start an emulator with Google Play.
2. Click **Run** ▶.
3. On first launch → **Sign in with Google** → allow Drive read access.
4. Catalog syncs automatically; tap folders to browse, tap a design for detail view.
5. Use the **refresh** icon in the top bar to sync again manually.

## Google Drive & OAuth setup

### 1. Google Cloud project

1. Go to [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project (or select an existing one).
3. Enable **Google Drive API** (APIs & Services → Library → search “Google Drive API”).

### 2. OAuth Android client

1. APIs & Services → **Credentials** → **Create credentials** → **OAuth client ID**.
2. If prompted, configure the OAuth consent screen (External is fine for testing).
3. Application type: **Android**.
4. Package name: `com.dracos`
5. SHA-1 certificate fingerprint (debug keystore):

   ```powershell
   # Windows (PowerShell) — finds keytool via Android Studio / JAVA_HOME
   .\scripts\get-debug-sha1.ps1
   ```

   ```bash
   # macOS / Linux
   keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android
   ```

   If the debug keystore does not exist yet, run the app once from Android Studio (or use the Windows script above, which creates it).

   Copy the **SHA-1** line into the Android OAuth client.

### 3. Drive folder

1. Create or choose a folder in Google Drive with your design files (see [folder layout](#drive-folder-layout-example)).
2. Open the folder in the browser. The URL looks like:
   ```
   https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz
   ```
3. Copy the ID after `/folders/` into `.env` as `DRIVE_ROOT_FOLDER_ID`.
4. Sign in on the device with the Google account that owns (or has access to) that folder.

### 4. First launch

- The app shows a **Sign in with Google** screen before the catalog.
- After sign-in, sync runs automatically (and on a 15-minute background schedule).
- Pull to refresh via the top-bar sync icon anytime.

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DRIVE_ROOT_FOLDER_ID` | Yes | Root folder ID in Google Drive |

Values are loaded from `.env` at the project root during Gradle sync and baked into `BuildConfig` at compile time. `.env` is gitignored; commit `.env.example` only.

## Stack

- Kotlin, Jetpack Compose, MVVM, Clean Architecture
- Room, WorkManager, Hilt
- Google Drive REST API v3 (readonly)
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
