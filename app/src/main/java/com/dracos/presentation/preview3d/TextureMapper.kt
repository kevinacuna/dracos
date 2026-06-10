package com.dracos.presentation.preview3d

import android.graphics.Bitmap
import com.google.android.filament.Engine
import com.google.android.filament.MaterialInstance
import com.google.android.filament.Texture
import com.google.android.filament.utils.ModelViewer
import com.google.android.filament.utils.TextureHelper

/**
 * Maps a 2D design bitmap onto the 3D model's base color channel.
 * Targets the first renderable's first material — override for multi-material GLBs.
 */
object TextureMapper {

    fun applyBaseColorTexture(
        engine: Engine,
        modelViewer: ModelViewer,
        bitmap: Bitmap,
    ) {
        val texture = TextureHelper.createTexture(engine, bitmap)
        val renderable = modelViewer.asset?.getFirstRenderable() ?: return
        val instance = modelViewer.asset?.getMaterialInstanceAt(renderable, 0) ?: return
        setBaseColorMap(instance, texture)
    }

    private fun setBaseColorMap(material: MaterialInstance, texture: Texture) {
        material.setParameter("baseColorMap", texture, TextureSampler())
    }
}

/** Minimal sampler wrapper — Filament MaterialInstance expects a sampler object. */
private class TextureSampler : com.google.android.filament.TextureSampler(
    com.google.android.filament.TextureSampler.MinFilter.LINEAR,
    com.google.android.filament.TextureSampler.MagFilter.LINEAR,
    com.google.android.filament.TextureSampler.WrapMode.CLAMP_TO_EDGE,
)
