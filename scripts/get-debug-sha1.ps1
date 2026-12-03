# Prints the debug keystore SHA-1 for Google OAuth (Android client).
# Uses Android Studio's bundled keytool when keytool is not on PATH.

$ErrorActionPreference = "Stop"

function Find-Keytool {
    if ($env:JAVA_HOME) {
        $fromJavaHome = Join-Path $env:JAVA_HOME "bin\keytool.exe"
        if (Test-Path $fromJavaHome) { return $fromJavaHome }
    }

    $candidates = @(
        "$env:LOCALAPPDATA\Programs\Android\Android Studio\jbr\bin\keytool.exe",
        "${env:ProgramFiles}\Android\Android Studio\jbr\bin\keytool.exe",
        "${env:ProgramFiles(x86)}\Android\Android Studio\jbr\bin\keytool.exe"
    )

    foreach ($path in $candidates) {
        if (Test-Path $path) { return $path }
    }

    $onPath = Get-Command keytool -ErrorAction SilentlyContinue
    if ($onPath) { return $onPath.Source }

    throw @"
keytool not found. Install Android Studio or set JAVA_HOME to a JDK that includes keytool.
Tried:
  - JAVA_HOME\bin\keytool.exe
  - Android Studio jbr\bin\keytool.exe
  - PATH
"@
}

$keytool = Find-Keytool
$androidDir = Join-Path $env:USERPROFILE ".android"
$keystore = Join-Path $androidDir "debug.keystore"

if (-not (Test-Path $androidDir)) {
    New-Item -ItemType Directory -Path $androidDir -Force | Out-Null
}

if (-not (Test-Path $keystore)) {
    Write-Host "Debug keystore not found. Creating $keystore ..."
    & $keytool -genkeypair -v `
        -keystore $keystore `
        -alias androiddebugkey `
        -keyalg RSA -keysize 2048 -validity 10000 `
        -storepass android -keypass android `
        -dname "CN=Android Debug,O=Android,C=US" | Out-Null
}

Write-Host "Using keytool: $keytool"
Write-Host ""
& $keytool -list -v `
    -keystore $keystore `
    -alias androiddebugkey `
    -storepass android `
    -keypass android
