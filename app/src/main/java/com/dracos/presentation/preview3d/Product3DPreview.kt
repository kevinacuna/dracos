package com.dracos.presentation.preview3d

import android.view.SurfaceView
import android.view.Choreographer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import com.google.android.filament.Engine
import com.google.android.filament.Renderer
import com.google.android.filament.Scene
import com.google.android.filament.View
import com.google.android.filament.android.UiHelper
import com.google.android.filament.utils.ModelViewer
import java.io.File
import java.nio.ByteBuffer

/**
 * Filament-based 3D preview that loads a GLB from assets and applies
 * the downloaded design image as a baseColor texture on the first material.
 *
 * Place GLB models in app/src/main/assets/models/ (cup.glb, shirt.glb, etc.)
 */
@Composable
fun Product3DPreview(
    modelAssetPath: String,
    textureFilePath: String?,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val holder = remember { FilamentPreviewHolder(context) }

    DisposableEffect(modelAssetPath, textureFilePath) {
        holder.loadModel(modelAssetPath)
        textureFilePath?.let { path ->
            if (File(path).exists()) holder.applyTexture(path)
        }
        holder.startRendering()
        onDispose { holder.destroy() }
    }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            SurfaceView(ctx).also { surface ->
                holder.attachSurface(surface)
            }
        },
    )
}

private class FilamentPreviewHolder(private val context: android.content.Context) {

    private lateinit var engine: Engine
    private lateinit var modelViewer: ModelViewer
    private lateinit var uiHelper: UiHelper
    private var choreographer: Choreographer? = null
    private val frameCallback = Choreographer.FrameCallback { frameTimeNanos ->
        choreographer?.postFrameCallback(frameCallback)
        if (::modelViewer.isInitialized) {
            modelViewer.render(frameTimeNanos)
        }
    }

    fun attachSurface(surfaceView: SurfaceView) {
        engine = Engine.create()
        modelViewer = ModelViewer(surfaceView, engine)
        uiHelper = UiHelper(UiHelper.ContextErrorPolicy.DONT_CHECK).apply {
            renderCallback = object : UiHelper.RendererCallback {
                override fun onNativeWindowChanged(surface: android.view.Surface) {
                    modelViewer.view.viewport = View.Viewport(0, 0, surfaceView.width, surfaceView.height)
                }
                override fun onDetachedFromSurface() {}
                override fun onResized(width: Int, height: Int) {
                    modelViewer.view.viewport = View.Viewport(0, 0, width, height)
                    modelViewer.camera.setProjection(
                        45.0,
                        width.toDouble() / height.coerceAtLeast(1),
                        0.1,
                        100.0,
                        com.google.android.filament.Camera.Fov.VERTICAL,
                    )
                }
            }
            attachTo(surfaceView)
        }
    }

    fun loadModel(assetPath: String) {
        if (!::modelViewer.isInitialized) return
        context.assets.open(assetPath).use { stream ->
            val bytes = stream.readBytes()
            val buffer = ByteBuffer.wrap(bytes)
            modelViewer.loadModelGlb(buffer)
            modelViewer.transformToUnitCube()
        }
    }

    fun applyTexture(localImagePath: String) {
        if (!::modelViewer.isInitialized) return
        val bitmap = android.graphics.BitmapFactory.decodeFile(localImagePath) ?: return
        TextureMapper.applyBaseColorTexture(engine, modelViewer, bitmap)
        bitmap.recycle()
    }

    fun startRendering() {
        choreographer = Choreographer.getInstance()
        choreographer?.postFrameCallback(frameCallback)
    }

    fun destroy() {
        choreographer?.removeFrameCallback(frameCallback)
        if (::engine.isInitialized) {
            engine.destroy()
        }
    }
}
