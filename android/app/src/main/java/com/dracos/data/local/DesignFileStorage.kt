package com.dracos.data.local

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.dracos.domain.model.ProductItem
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.max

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

    suspend fun generateAndSaveThumbnail(
        productId: String,
        designBytes: ByteArray,
        maxDimensionPx: Int = THUMBNAIL_MAX_PX,
    ): File? = withContext(Dispatchers.IO) {
        runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(designBytes, 0, designBytes.size, bounds)
            val width = bounds.outWidth
            val height = bounds.outHeight
            if (width <= 0 || height <= 0) return@runCatching null

            var sampleSize = 1
            while (max(width / sampleSize, height / sampleSize) > maxDimensionPx * 2) {
                sampleSize *= 2
            }

            val decodeOptions = BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            val decoded = BitmapFactory.decodeByteArray(designBytes, 0, designBytes.size, decodeOptions)
                ?: return@runCatching null

            val scaled = try {
                val maxSide = max(decoded.width, decoded.height)
                if (maxSide > maxDimensionPx) {
                    val ratio = maxDimensionPx.toFloat() / maxSide.toFloat()
                    Bitmap.createScaledBitmap(
                        decoded,
                        (decoded.width * ratio).toInt().coerceAtLeast(1),
                        (decoded.height * ratio).toInt().coerceAtLeast(1),
                        true,
                    )
                } else {
                    decoded
                }
            } finally {
                // recycled below if a separate scaled copy was allocated
            }

            try {
                val out = ByteArrayOutputStream()
                scaled.compress(Bitmap.CompressFormat.JPEG, 85, out)
                val file = File(thumbnailsRoot, "$productId.jpg")
                file.writeBytes(out.toByteArray())
                file
            } finally {
                if (scaled !== decoded) scaled.recycle()
                decoded.recycle()
            }
        }.getOrNull()
    }

    fun getDesignFile(localPath: String?): File? =
        localPath?.let { File(it).takeIf { f -> f.exists() } }

    suspend fun deleteDesign(localPath: String?, thumbnailPath: String? = null) = withContext(Dispatchers.IO) {
        localPath?.let { File(it).delete() }
        thumbnailPath?.let { File(it).delete() }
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
        private const val THUMBNAIL_MAX_PX = 320
    }
}
