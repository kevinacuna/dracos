package com.dracos.presentation.preview3d

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.google.android.filament.Engine
import com.google.android.filament.MaterialInstance
import com.google.android.filament.Texture
import com.google.android.filament.TextureSampler
import com.google.android.filament.android.TextureHelper
import com.google.android.filament.utils.ModelViewer
import java.io.File

/**
 * Maps a 2D design bitmap onto the 3D model's base color channel.
 * Applies to every material instance on the loaded GLB.
 */
object TextureMapper {

    fun applyBaseColorTextureFromFile(
        engine: Engine,
        modelViewer: ModelViewer,
        localImagePath: String,
    ): Boolean {
        val bitmap = decodeTextureBitmap(localImagePath) ?: return false
        return try {
            applyBaseColorTexture(engine, modelViewer, bitmap)
        } finally {
            bitmap.recycle()
        }
    }

    fun applyBaseColorTexture(
        engine: Engine,
        modelViewer: ModelViewer,
        bitmap: Bitmap,
    ): Boolean {
        val instances = modelViewer.asset?.instance?.materialInstances ?: return false
        if (instances.isEmpty()) return false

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
        return applied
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
