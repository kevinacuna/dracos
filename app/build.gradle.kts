plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("com.google.devtools.ksp")
    id("com.google.dagger.hilt.android")
}

android {
    namespace = "com.dracos"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.dracos"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        val driveRootFolderIdRaw = project.findProperty("DRIVE_ROOT_FOLDER_ID") as String?
        check(!driveRootFolderIdRaw.isNullOrBlank()) {
            "DRIVE_ROOT_FOLDER_ID is not set. Copy .env.example to .env and add your Google Drive folder ID."
        }
        val driveRootFolderId = normalizeDriveFolderId(driveRootFolderIdRaw)
        buildConfigField("String", "DRIVE_ROOT_FOLDER_ID", "\"$driveRootFolderId\"")
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

ksp {
    arg("room.schemaLocation", "$projectDir/schemas")
}

dependencies {
    // Compose
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    debugImplementation("androidx.compose.ui:ui-tooling")

    // Navigation
    implementation("androidx.navigation:navigation-compose:2.8.5")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")

    // Room
    val roomVersion = "2.6.1"
    implementation("androidx.room:room-runtime:$roomVersion")
    implementation("androidx.room:room-ktx:$roomVersion")
    ksp("androidx.room:room-compiler:$roomVersion")

    // WorkManager
    implementation("androidx.work:work-runtime-ktx:2.10.0")

    // Hilt
    implementation("com.google.dagger:hilt-android:2.52")
    ksp("com.google.dagger:hilt-compiler:2.52")
    implementation("androidx.hilt:hilt-navigation-compose:1.2.0")
    implementation("androidx.hilt:hilt-work:1.2.0")
    ksp("androidx.hilt:hilt-compiler:1.2.0")

    // Google Sign-In + Drive REST
    implementation("com.google.android.gms:play-services-auth:21.6.0")
    implementation("com.squareup.retrofit2:retrofit:2.11.0")
    implementation("com.squareup.retrofit2:converter-gson:2.11.0")
    implementation("com.squareup.okhttp3:logging-interceptor:4.12.0")

    // Coil for 2D thumbnails
    implementation("io.coil-kt:coil-compose:2.7.0")

    // Filament 3D
    implementation("com.google.android.filament:filament-android:1.54.5")
    implementation("com.google.android.filament:gltfio-android:1.54.5")
    implementation("com.google.android.filament:filament-utils-android:1.54.5")

    // Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // DataStore for sync metadata
    implementation("androidx.datastore:datastore-preferences:1.1.1")

    testImplementation("junit:junit:4.13.2")
}

/** Accepts a bare Drive folder ID or a full folder URL from .env. */
fun normalizeDriveFolderId(raw: String): String {
    val trimmed = raw.trim().trim('"', '\'')
    val foldersMarker = "/folders/"
    val markerIndex = trimmed.indexOf(foldersMarker)
    if (markerIndex >= 0) {
        return trimmed
            .substring(markerIndex + foldersMarker.length)
            .substringBefore('?')
            .substringBefore('/')
            .trim()
    }
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
        error("Could not parse DRIVE_ROOT_FOLDER_ID from URL: $trimmed")
    }
    return trimmed
}
