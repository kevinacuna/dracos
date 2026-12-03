package com.dracos.presentation.preview3d

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.net.Uri
import androidx.core.graphics.createBitmap
import androidx.core.graphics.scale
import androidx.core.graphics.withClip
import androidx.core.graphics.withTranslation
import com.google.android.filament.Engine
import com.google.android.filament.MaterialInstance
import com.google.android.filament.Texture
import com.google.android.filament.TextureSampler
import com.google.android.filament.android.TextureHelper
import com.google.android.filament.utils.ModelViewer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Maps a 2D design bitmap onto the 3D model's base color channel.
 * Mug models receive a white 1024x1024 atlas with the design mapped to the
 * full outer-wall UV island, handle excluded (see scripts/generate_cup_glb.py).
 */
object TextureMapper {

    private const val MUG_TEXTURE_SIZE = 1024
    // Must match PRINT_UV_* in scripts/generate_cup_glb.py and cup.glb TEXT COORD_0 island.
    private const val MUG_PRINT_U_MIN = 0.55f
    private const val MUG_PRINT_U_MAX = 0.90f
    private const val MUG_PRINT_V_MIN = 0.10f
    private const val MUG_PRINT_V_MAX = 0.65f
    private const val MUG_DESIGN_MARGIN_HORIZONTAL = 0f
    private const val MUG_DESIGN_MARGIN_VERTICAL = 0f

    /** Nudge the design on the 1024×1024 atlas (+right / +down, in pixels). */
    private const val MUG_DESIGN_OFFSET_X = 0
    private const val MUG_DESIGN_OFFSET_Y = 0

    /** Flip horizontally so text reads correctly on the wrapped mug exterior. */
    private const val MUG_MIRROR_HORIZONTAL = true

    suspend fun prepareBaseColorBitmapFromFile(
        localImagePath: String,
        useMugLayout: Boolean = false,
    ): Bitmap? = withContext(Dispatchers.IO) {
        val decoded = decodeTextureBitmap(localImagePath) ?: return@withContext null
        composeIfNeeded(decoded, useMugLayout)
    }

    suspend fun prepareBaseColorBitmapFromUri(
        context: Context,
        uri: Uri,
        useMugLayout: Boolean = false,
    ): Bitmap? = withContext(Dispatchers.IO) {
        val decoded = runCatching {
            context.contentResolver.openInputStream(uri)?.use { stream ->
                val options = BitmapFactory.Options().apply {
                    inPreferredConfig = Bitmap.Config.ARGB_8888
                }
                BitmapFactory.decodeStream(stream, null, options)
            }
        }.getOrNull() ?: return@withContext null
        composeIfNeeded(decoded, useMugLayout)
    }

    private fun composeIfNeeded(decoded: Bitmap, useMugLayout: Boolean): Bitmap {
        if (!useMugLayout) return decoded
        return try {
            composeMugTexture(decoded)
        } finally {
            decoded.recycle()
        }
    }

    fun applyPreparedTexture(
        engine: Engine,
        modelViewer: ModelViewer,
        bitmap: Bitmap,
        previousTexture: Texture? = null,
    ): Texture? {
        val instances = modelViewer.asset?.instance?.materialInstances ?: return previousTexture
        if (instances.isEmpty()) return previousTexture

        val softwareBitmap = toSoftwareBitmap(bitmap)
        val texture = createTextureFromBitmap(engine, softwareBitmap)
        if (softwareBitmap !== bitmap) {
            softwareBitmap.recycle()
        }

        val sampler = TextureSampler(
            TextureSampler.MinFilter.LINEAR_MIPMAP_LINEAR,
            TextureSampler.MagFilter.LINEAR,
            TextureSampler.WrapMode.CLAMP_TO_EDGE,
        )
        var applied = false
        for (instance in instances) {
            if (setBaseColorMap(instance, texture, sampler)) {
                applied = true
            }
        }
        return if (applied) {
            if (previousTexture != null && previousTexture !== texture) {
                runCatching { engine.destroyTexture(previousTexture) }
            }
            texture
        } else {
            runCatching { engine.destroyTexture(texture) }
            previousTexture
        }
    }

    fun usesMugLayout(modelPath: String): Boolean {
        val fileName = modelPath.substringAfterLast('/')
        return fileName == "cup.glb" || fileName == "generic.glb"
    }

    internal fun composeMugTexture(design: Bitmap): Bitmap {
        val atlas = createBitmap(MUG_TEXTURE_SIZE, MUG_TEXTURE_SIZE, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(atlas)
        canvas.drawColor(Color.WHITE)

        val islandLeft = (MUG_PRINT_U_MIN * MUG_TEXTURE_SIZE).roundToInt()
        val islandTop = (MUG_PRINT_V_MIN * MUG_TEXTURE_SIZE).roundToInt()
        val islandRight = (MUG_PRINT_U_MAX * MUG_TEXTURE_SIZE).roundToInt()
        val islandBottom = (MUG_PRINT_V_MAX * MUG_TEXTURE_SIZE).roundToInt()
        val islandWidth = islandRight - islandLeft
        val islandHeight = islandBottom - islandTop

        val marginX = (islandWidth * MUG_DESIGN_MARGIN_HORIZONTAL).roundToInt()
        val marginY = (islandHeight * MUG_DESIGN_MARGIN_VERTICAL).roundToInt()
        val destRect = RectF(
            (islandLeft + marginX).toFloat(),
            (islandTop + marginY).toFloat(),
            (islandRight - marginX).toFloat(),
            (islandBottom - marginY).toFloat(),
        )

        val maxWidth = destRect.width().roundToInt().coerceAtLeast(1)
        val maxHeight = destRect.height().roundToInt().coerceAtLeast(1)
        val scale = min(
            maxWidth.toFloat() / design.width.toFloat(),
            maxHeight.toFloat() / design.height.toFloat(),
        )
        val scaledWidth = (design.width * scale).roundToInt().coerceAtLeast(1)
        val scaledHeight = (design.height * scale).roundToInt().coerceAtLeast(1)
        val scaledDesign = design.scale(scaledWidth, scaledHeight)

        val drawLeft = (destRect.centerX() - scaledWidth / 2f).roundToInt() + MUG_DESIGN_OFFSET_X
        val drawTop = (destRect.centerY() - scaledHeight / 2f).roundToInt() + MUG_DESIGN_OFFSET_Y

        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        val src = Rect(0, 0, scaledDesign.width, scaledDesign.height)
        val dst = Rect(drawLeft, drawTop, drawLeft + scaledWidth, drawTop + scaledHeight)
        // Handle, inner wall, and rim sample WHITE_UV at the atlas corner; clip so the
        // design stays on the outer-wall island only (full circumference, handle excluded).
        canvas.withClip(islandLeft, islandTop, islandRight, islandBottom) {
            if (MUG_MIRROR_HORIZONTAL) {
                withTranslation(dst.right.toFloat(), dst.top.toFloat()) {
                    scale(-1f, 1f)
                    drawBitmap(scaledDesign, src, Rect(0, 0, dst.width(), dst.height()), paint)
                }
            } else {
                drawBitmap(scaledDesign, src, dst, paint)
            }
        }
        if (scaledDesign !== design) {
            scaledDesign.recycle()
        }
        return atlas
    }

    private fun decodeTextureBitmap(localImagePath: String): Bitmap? {
        if (!File(localImagePath).exists()) return null
        val options = BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        return BitmapFactory.decodeFile(localImagePath, options)
    }

    private fun toSoftwareBitmap(bitmap: Bitmap): Bitmap =
        if (bitmap.config == Bitmap.Config.HARDWARE) {
            bitmap.copy(Bitmap.Config.ARGB_8888, false) ?: bitmap
        } else {
            bitmap
        }

    private fun createTextureFromBitmap(engine: Engine, bitmap: Bitmap): Texture {
        val texture = Texture.Builder()
            .width(bitmap.width)
            .height(bitmap.height)
            .sampler(Texture.Sampler.SAMPLER_2D)
            .format(Texture.InternalFormat.SRGB8_A8)
            .levels(0xff)
            .build(engine)
        TextureHelper.setBitmap(engine, texture, 0, bitmap)
        texture.generateMipmaps(engine)
        return texture
    }

    /**
     * GLBs exported without a baseColorTexture disable texture lookup (baseColorIndex = -1).
     * Setting baseColorIndex to 0 enables UV0 sampling before binding the design map.
     * See https://github.com/google/filament/issues/3684
     */
    private fun setBaseColorMap(
        material: MaterialInstance,
        texture: Texture,
        sampler: TextureSampler,
    ): Boolean = runCatching {
        material.setParameter("baseColorIndex", 0)
        material.setParameter("baseColorMap", texture, sampler)
    }.isSuccess
}
