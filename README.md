# Dracos

Offline-first Android catalog for printable designs synced from Google Drive.

## Quick start

1. Open this folder in **Android Studio**.
2. Copy the environment template and set your Drive folder ID:

   ```bash
   # macOS / Linux / Git Bash
   cp .env.example .env
   ```

   ```powershell
   # Windows PowerShell
   Copy-Item .env.example .env
   ```
   Edit `.env`:
   ```properties
   DRIVE_ROOT_FOLDER_ID=your_google_drive_folder_id
   ```
3. Complete [Google Drive & OAuth setup](#google-drive--oauth-setup) below.
4. Add GLB models under `app/src/main/assets/models/` (see README there).
5. Sync Gradle and run on API 26+.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for sync algorithm, ID generation, retry strategy, and performance notes.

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

   ```bash
   # Windows (PowerShell)
   keytool -list -v -keystore "$env:USERPROFILE\.android\debug.keystore" -alias androiddebugkey -storepass android -keypass android

   # macOS / Linux
   keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android
   ```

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

- The app requests `drive.readonly` scope on sign-in.
- After sign-in, sync runs in the background (and on a 15-minute schedule).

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
