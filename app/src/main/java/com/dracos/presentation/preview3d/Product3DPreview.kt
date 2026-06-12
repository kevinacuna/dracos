package com.dracos.presentation.preview3d

import android.content.Context
import android.view.Choreographer
import android.view.MotionEvent
import android.view.SurfaceView
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import com.dracos.domain.model.ProductType
import com.dracos.domain.model.ResolvedModelSource
import com.google.android.filament.utils.Manipulator
import com.google.android.filament.utils.ModelViewer
import java.io.File
import java.nio.ByteBuffer

private const val HOLDER_TAG_KEY = 0x44524353 // "DRCS"

/**
 * Filament-based 3D preview that loads a GLB from assets or a synced local file
 * and applies the downloaded design image as a baseColor texture on the first material.
 */
@Composable
fun Product3DPreview(
    modelSource: ResolvedModelSource,
    textureFilePath: String?,
    productType: ProductType = ProductType.GENERIC,
    resetSignal: Int = 0,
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

    val modelPath = when (modelSource) {
        is ResolvedModelSource.Asset -> modelSource.path
        is ResolvedModelSource.Local -> modelSource.path
    }
    val cameraProductType = if (
        productType == ProductType.CUP || TextureMapper.usesMugLayout(modelPath)
    ) {
        ProductType.CUP
    } else {
        productType
    }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            val surfaceView = SurfaceView(ctx)
            val manipulator = PreviewCamera.createManipulator(
                width = surfaceView.width,
                height = surfaceView.height,
                productType = cameraProductType,
            )
            val modelViewer = ModelViewer(surfaceView, manipulator = manipulator)
            FilamentSceneLighting.setup(ctx, modelViewer)
            surfaceView.setOnTouchListener { view, event ->
                if (event.actionMasked == MotionEvent.ACTION_DOWN) {
                    view.parent?.requestDisallowInterceptTouchEvent(true)
                }
                modelViewer.onTouchEvent(event)
                true
            }
            val holder = FilamentPreviewHolder(ctx, modelViewer, manipulator)
            surfaceView.setTag(HOLDER_TAG_KEY, holder)
            surfaceView
        },
        update = { surfaceView ->
            val holder = surfaceView.getTag(HOLDER_TAG_KEY) as? FilamentPreviewHolder ?: return@AndroidView
            runCatching {
                holder.load(modelSource, textureFilePath, modelKey, productType)
                if (resetSignal > holder.lastResetSignal) {
                    holder.lastResetSignal = resetSignal
                    holder.resetView()
                }
            }.onFailure { error ->
                loadError = error.message ?: "Failed to load 3D model"
                holder.stopRendering()
            }
        },
        onRelease = { surfaceView ->
            val holder = surfaceView.getTag(HOLDER_TAG_KEY) as? FilamentPreviewHolder
            holder?.stopRendering()
            surfaceView.setTag(HOLDER_TAG_KEY, null)
        },
    )
}

private class FilamentPreviewHolder(
    private val context: Context,
    private val modelViewer: ModelViewer,
    private val manipulator: Manipulator,
) {
    var lastResetSignal = 0
    private var loadedKey: String? = null
    private var rendering = false
    private var choreographer: Choreographer? = null

    private val frameCallback: Choreographer.FrameCallback = object : Choreographer.FrameCallback {
        override fun doFrame(frameTimeNanos: Long) {
            if (!rendering) return
            choreographer?.postFrameCallback(this)
            runCatching { modelViewer.render(frameTimeNanos) }
        }
    }

    fun load(
        modelSource: ResolvedModelSource,
        textureFilePath: String?,
        modelKey: String,
        productType: ProductType,
    ) {
        val textureKey = textureFilePath ?: ""
        val loadKey = "$modelKey|$textureKey"
        if (loadKey == loadedKey) return
        loadedKey = loadKey

        val modelPath = when (modelSource) {
            is ResolvedModelSource.Asset -> modelSource.path
            is ResolvedModelSource.Local -> modelSource.path
        }
        when (modelSource) {
            is ResolvedModelSource.Asset -> loadModelFromAsset(modelSource.path)
            is ResolvedModelSource.Local -> loadModelFromFile(modelSource.path)
        }
        textureFilePath?.let { path ->
            if (File(path).exists()) applyTexture(path, modelPath, productType)
        }
        startRendering()
    }

    fun resetView() {
        modelViewer.clearRootTransform()
        modelViewer.transformToUnitCube()
        PreviewCamera.resetToHome(manipulator)
    }

    private fun loadModelFromAsset(assetPath: String) {
        context.assets.open(assetPath).use { stream ->
            val buffer = ByteBuffer.wrap(stream.readBytes())
            modelViewer.loadModelGlb(buffer)
            modelViewer.transformToUnitCube()
        }
    }

    private fun loadModelFromFile(filePath: String) {
        File(filePath).inputStream().use { stream ->
            val buffer = ByteBuffer.wrap(stream.readBytes())
            modelViewer.loadModelGlb(buffer)
            modelViewer.transformToUnitCube()
        }
    }

    private fun applyTexture(
        localImagePath: String,
        modelPath: String,
        productType: ProductType,
    ) {
        val useMugLayout = productType == ProductType.CUP || TextureMapper.usesMugLayout(modelPath)
        TextureMapper.applyBaseColorTextureFromFile(
            modelViewer.engine,
            modelViewer,
            localImagePath,
            useMugLayout = useMugLayout,
        )
    }

    fun startRendering() {
        if (rendering) return
        rendering = true
        choreographer = Choreographer.getInstance()
        choreographer?.postFrameCallback(frameCallback)
    }

    fun stopRendering() {
        rendering = false
        choreographer?.removeFrameCallback(frameCallback)
        choreographer = null
    }
}
