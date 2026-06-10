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
import com.dracos.domain.model.ResolvedModelSource
import com.google.android.filament.Engine
import com.google.android.filament.Viewport
import com.google.android.filament.android.UiHelper
import com.google.android.filament.utils.ModelViewer
import java.io.File
import java.nio.ByteBuffer

/**
 * Filament-based 3D preview that loads a GLB from assets or a synced local file
 * and applies the downloaded design image as a baseColor texture on the first material.
 */
@Composable
fun Product3DPreview(
    modelSource: ResolvedModelSource,
    textureFilePath: String?,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val modelKey = when (modelSource) {
        is ResolvedModelSource.Asset -> "asset:${modelSource.path}"
        is ResolvedModelSource.Local -> "local:${modelSource.path}"
    }

    val assetExists = remember(modelKey) {
        when (modelSource) {
            is ResolvedModelSource.Asset -> {
                runCatching { context.assets.open(modelSource.path).close(); true }.getOrDefault(false)
            }
            is ResolvedModelSource.Local -> File(modelSource.path).exists()
        }
    }

    if (!assetExists) {
        Box(modifier = modifier, contentAlignment = Alignment.Center) {
            val label = when (modelSource) {
                is ResolvedModelSource.Asset -> modelSource.path.substringAfterLast('/')
                is ResolvedModelSource.Local -> modelSource.path.substringAfterLast('/')
            }
            Text(
                text = "3D model not available.\nAdd $label to assets/models/ or sync model.glb from Drive.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        return
    }

    var loadError by remember(modelKey) { mutableStateOf<String?>(null) }

    if (loadError != null) {
        Box(modifier = modifier, contentAlignment = Alignment.Center) {
            Text(
                text = loadError!!,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
        return
    }

    val holder = remember(modelKey) { FilamentPreviewHolder(context) }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            SurfaceView(ctx).also { surface ->
                runCatching { holder.attachSurface(surface) }
                    .onFailure { error -> loadError = error.message ?: "Failed to start 3D preview" }
            }
        },
        onRelease = { holder.destroy() },
    )

    DisposableEffect(modelKey, textureFilePath) {
        runCatching {
            when (modelSource) {
                is ResolvedModelSource.Asset -> holder.loadModelFromAsset(modelSource.path)
                is ResolvedModelSource.Local -> holder.loadModelFromFile(modelSource.path)
            }
            textureFilePath?.let { path ->
                if (File(path).exists()) holder.applyTexture(path)
            }
            holder.startRendering()
        }.onFailure { error ->
            loadError = error.message ?: "Failed to load 3D model"
        }
        onDispose { }
    }
}

private class FilamentPreviewHolder(private val context: android.content.Context) {

    private var engine: Engine? = null
    private var modelViewer: ModelViewer? = null
    private var uiHelper: UiHelper? = null
    private var choreographer: Choreographer? = null
    private var destroyed = false
    private val frameCallback: Choreographer.FrameCallback = Choreographer.FrameCallback { frameTimeNanos ->
        if (destroyed) return@FrameCallback
        choreographer?.postFrameCallback(frameCallback)
        modelViewer?.render(frameTimeNanos)
    }

    fun attachSurface(surfaceView: SurfaceView) {
        check(!destroyed) { "FilamentPreviewHolder already destroyed" }
        val eng = Engine.create()
        val viewer = ModelViewer(surfaceView, eng)
        engine = eng
        modelViewer = viewer
        uiHelper = UiHelper(UiHelper.ContextErrorPolicy.DONT_CHECK).apply {
            renderCallback = object : UiHelper.RendererCallback {
                override fun onNativeWindowChanged(surface: android.view.Surface) {
                    viewer.view.viewport = Viewport(0, 0, surfaceView.width, surfaceView.height)
                }

                override fun onDetachedFromSurface() {}

                override fun onResized(width: Int, height: Int) {
                    viewer.view.viewport = Viewport(0, 0, width, height)
                    viewer.camera.setProjection(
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

    fun loadModelFromAsset(assetPath: String) {
        val viewer = modelViewer ?: return
        context.assets.open(assetPath).use { stream ->
            val buffer = ByteBuffer.wrap(stream.readBytes())
            viewer.loadModelGlb(buffer)
            viewer.transformToUnitCube()
        }
    }

    fun loadModelFromFile(filePath: String) {
        val viewer = modelViewer ?: return
        File(filePath).inputStream().use { stream ->
            val buffer = ByteBuffer.wrap(stream.readBytes())
            viewer.loadModelGlb(buffer)
            viewer.transformToUnitCube()
        }
    }

    fun applyTexture(localImagePath: String) {
        val eng = engine ?: return
        val viewer = modelViewer ?: return
        val bitmap = android.graphics.BitmapFactory.decodeFile(localImagePath) ?: return
        TextureMapper.applyBaseColorTexture(eng, viewer, bitmap)
        bitmap.recycle()
    }

    fun startRendering() {
        if (destroyed) return
        choreographer = Choreographer.getInstance()
        choreographer?.postFrameCallback(frameCallback)
    }

    fun destroy() {
        if (destroyed) return
        destroyed = true
        choreographer?.removeFrameCallback(frameCallback)
        choreographer = null
        uiHelper?.detach()
        uiHelper = null
        engine?.destroy()
        engine = null
        modelViewer = null
    }
}
