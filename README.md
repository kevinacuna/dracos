# Dracos — Web Studio & Android Workspace

This project contains both the **Dracos Web App** and the **Dracos Android App** (`kevinacuna/dracos`).

## Project Layout

- `src/`, `public/`, `index.html`: **Dracos Web App** (React + TypeScript + Three.js + Google Identity Services OAuth + Google Drive API v3)
- `android/`: **Dracos Android App** (Kotlin + Jetpack Compose + Room + Hilt + WorkManager + Filament 3D)

## Web App Features

- **Google Drive Sync**: Signs in via Google Identity Services (`https://www.googleapis.com/auth/drive.readonly`, configured via `VITE_GOOGLE_CLIENT_ID` or the Drive Settings modal) and crawls your `DRIVE_ROOT_FOLDER_ID` hierarchy, including optional per-category `model.glb` overrides.
- **Deterministic Product IDs**: Port of `ProductIdGenerator.kt` (`FOLDER-PREFIX-FILE-HASH`).
- **Interactive 3D Preview**: Three.js `GLTFLoader` with `cup.glb` 1024×1024 UV-island canvas texture mapping (`TextureMapper`), `shirt.glb`, `generic.glb`, camera presets, and local PNG upload testing.

## Updating the Android App & Backing Up to GitHub

Because this AI Studio container runs the Web toolchain (Node.js/Vite), use Android Studio (or a separate Android AI Studio project) to compile `android/` into an APK.

To push updates back to `https://github.com/kevinacuna/dracos`:

```bash
git checkout -b update/web-and-android
git add .
git commit -m "Add Dracos web previewer and sync Android workspace"
git push -u origin update/web-and-android
```
