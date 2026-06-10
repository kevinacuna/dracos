package com.dracos.presentation.preview3d

import android.graphics.Bitmap
import com.google.android.filament.Engine
import com.google.android.filament.MaterialInstance
import com.google.android.filament.Texture
import com.google.android.filament.TextureSampler
import com.google.android.filament.android.TextureHelper
import com.google.android.filament.utils.ModelViewer

/**
 * Maps a 2D design bitmap onto the 3D model's base color channel.
 * Targets the first material instance — override for multi-material GLBs.
 */
object TextureMapper {

    fun applyBaseColorTexture(
        engine: Engine,
        modelViewer: ModelViewer,
        bitmap: Bitmap,
    ) {
        val instance = modelViewer.asset?.instance?.materialInstances?.firstOrNull() ?: return
        val texture = createTextureFromBitmap(engine, bitmap)
        runCatching { setBaseColorMap(instance, texture) }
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

    private fun setBaseColorMap(material: MaterialInstance, texture: Texture) {
        material.setParameter(
            "baseColorMap",
            texture,
            TextureSampler(
                TextureSampler.MinFilter.LINEAR,
                TextureSampler.MagFilter.LINEAR,
                TextureSampler.WrapMode.CLAMP_TO_EDGE,
            ),
        )
    }
}
