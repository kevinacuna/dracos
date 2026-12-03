package com.dracos.data.local

import android.content.Context
import com.dracos.domain.model.ProductItem
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.security.MessageDigest
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Persists design images under:
 *   /Android/data/com.dracos/files/designs/{pathHash}/{fileName}
 *
 * Scoped storage — no legacy WRITE_EXTERNAL_STORAGE needed on API 26+.
 */
@Singleton
class DesignFileStorage @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    private val designsRoot: File
        get() = File(context.getExternalFilesDir(null), DESIGNS_DIR).also { it.mkdirs() }

    private val thumbnailsRoot: File
        get() = File(context.getExternalFilesDir(null), THUMBNAILS_DIR).also { it.mkdirs() }

    suspend fun saveDesign(product: ProductItem, bytes: ByteArray): File = withContext(Dispatchers.IO) {
        val dir = File(designsRoot, pathHash(product.fullPath))
        dir.mkdirs()
        val file = File(dir, sanitizeFileName(product.name))
        file.writeBytes(bytes)
        file
    }

    suspend fun saveThumbnail(productId: String, bytes: ByteArray): File = withContext(Dispatchers.IO) {
        val file = File(thumbnailsRoot, "$productId.jpg")
        file.writeBytes(bytes)
        file
    }

    fun getDesignFile(localPath: String?): File? =
        localPath?.let { File(it).takeIf { f -> f.exists() } }

    suspend fun deleteDesign(localPath: String?) = withContext(Dispatchers.IO) {
        localPath?.let { File(it).delete() }
    }

    suspend fun deleteOrphans(validPaths: Set<String>) = withContext(Dispatchers.IO) {
        designsRoot.walkTopDown()
            .filter { it.isFile }
            .filter { it.absolutePath !in validPaths }
            .forEach { it.delete() }
    }

    fun designsDirectory(): File = designsRoot

    private fun pathHash(fullPath: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(fullPath.toByteArray())
            .take(4)
            .joinToString("") { "%02x".format(it) }

    private fun sanitizeFileName(name: String): String =
        name.replace(Regex("""[\\/:*?"<>|]"""), "_")

    companion object {
        const val DESIGNS_DIR = "designs"
        const val THUMBNAILS_DIR = "thumbnails"
    }
}
