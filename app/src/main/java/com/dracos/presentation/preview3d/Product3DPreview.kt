package com.dracos.presentation.preview3d

import android.view.Choreographer
import android.view.SurfaceView
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import com.google.android.filament.Engine
import com.google.android.filament.Viewport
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
    val assetExists = remember(modelAssetPath) {
        runCatching { context.assets.open(modelAssetPath).close(); true }.getOrDefault(false)
    }

    if (!assetExists) {
        Box(modifier = modifier, contentAlignment = Alignment.Center) {
            Text(
                text = "3D model not bundled.\nAdd ${modelAssetPath.substringAfterLast('/')} to assets/models/.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        return
    }

    val holder = remember { FilamentPreviewHolder(context) }
    var surfaceReady by remember { mutableStateOf(false) }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            SurfaceView(ctx).also { surface ->
                holder.attachSurface(surface)
                surfaceReady = true
            }
        },
    )

    DisposableEffect(modelAssetPath, textureFilePath, surfaceReady) {
        if (!surfaceReady) return@DisposableEffect onDispose {}
        holder.loadModel(modelAssetPath)
        textureFilePath?.let { path ->
            if (File(path).exists()) holder.applyTexture(path)
        }
        holder.startRendering()
        onDispose { holder.destroy() }
    }
}

private class FilamentPreviewHolder(private val context: android.content.Context) {

    private lateinit var engine: Engine
    private lateinit var modelViewer: ModelViewer
    private lateinit var uiHelper: UiHelper
    private var choreographer: Choreographer? = null
    private val frameCallback: Choreographer.FrameCallback = Choreographer.FrameCallback { frameTimeNanos ->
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
                    modelViewer.view.viewport = Viewport(0, 0, surfaceView.width, surfaceView.height)
                }

                override fun onDetachedFromSurface() {}

                override fun onResized(width: Int, height: Int) {
                    modelViewer.view.viewport = Viewport(0, 0, width, height)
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
        runCatching {
            context.assets.open(assetPath).use { stream ->
                val bytes = stream.readBytes()
                val buffer = ByteBuffer.wrap(bytes)
                modelViewer.loadModelGlb(buffer)
                modelViewer.transformToUnitCube()
            }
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
