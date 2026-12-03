package com.dracos.domain.util

import android.content.Context
import com.dracos.domain.model.ResolvedModelSource
import dagger.hilt.android.qualifiers.ApplicationContext
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Maps Drive category folder names (first path segment) to bundled GLB assets.
 * Optional per-category [modelLocalPath] from Drive overrides the bundled asset.
 */
@Singleton
class ProductModelResolver @Inject constructor(
    @ApplicationContext context: Context,
) {
    private val manifest: Map<String, String> = loadManifest(context)

    fun categoryName(fullPath: String): String? =
        fullPath.split('/').firstOrNull { it.isNotBlank() }

    fun resolveAsset(categoryName: String?): String {
        if (categoryName.isNullOrBlank()) return DEFAULT_ASSET
        return manifest[categoryName.uppercase()] ?: DEFAULT_ASSET
    }

    fun resolveAssetFromPath(fullPath: String): String =
        resolveAsset(categoryName(fullPath))

    fun resolve(
        fullPath: String,
        modelLocalPath: String?,
    ): ResolvedModelSource {
        val local = modelLocalPath?.takeIf { java.io.File(it).exists() }
        if (local != null) return ResolvedModelSource.Local(local)
        return ResolvedModelSource.Asset(resolveAssetFromPath(fullPath))
    }

    private fun loadManifest(context: Context): Map<String, String> = runCatching {
        context.assets.open(MANIFEST_PATH).bufferedReader().use { reader ->
            val json = JSONObject(reader.readText())
            json.keys().asSequence().associateWith { key ->
                json.getString(key)
            }
        }
    }.getOrElse { emptyMap() }

    companion object {
        const val MANIFEST_PATH = "models/manifest.json"
        const val DEFAULT_ASSET = "models/generic.glb"
        const val DRIVE_MODEL_FILE_NAME = "model.glb"
    }
}
