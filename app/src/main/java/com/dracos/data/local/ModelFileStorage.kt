package com.dracos.data.local

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

/** Caches optional per-category model.glb files downloaded from Google Drive. */
@Singleton
class ModelFileStorage @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    private val modelsRoot: File
        get() = File(context.getExternalFilesDir(null), MODELS_DIR).also { it.mkdirs() }

    suspend fun saveCategoryModel(categoryDriveId: String, bytes: ByteArray): File =
        withContext(Dispatchers.IO) {
            val file = File(modelsRoot, "$categoryDriveId.glb")
            file.writeBytes(bytes)
            file
        }

    suspend fun deleteCategoryModel(categoryDriveId: String) = withContext(Dispatchers.IO) {
        File(modelsRoot, "$categoryDriveId.glb").delete()
    }

    fun getCategoryModelPath(categoryDriveId: String): String? =
        File(modelsRoot, "$categoryDriveId.glb").takeIf { it.exists() }?.absolutePath

    companion object {
        const val MODELS_DIR = "models"
    }
}
