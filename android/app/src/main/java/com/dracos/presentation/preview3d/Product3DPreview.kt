package com.dracos.presentation.preview3d

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.view.Choreographer
import android.view.MotionEvent
import android.view.SurfaceView
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.dracos.domain.model.ProductType
import com.dracos.domain.model.ResolvedModelSource
import com.google.android.filament.Texture
import com.google.android.filament.utils.Manipulator
import com.google.android.filament.utils.ModelViewer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.nio.ByteBuffer

private const val HOLDER_TAG_KEY = 0x44524353 // "DRCS"

private data class PreparedPreviewAssets(
    val modelKey: String,
    val modelBuffer: ByteBuffer,
    val textureKey: String,
    val textureBitmap: Bitmap?,
)

/**
 * Filament-based 3D preview that loads a GLB and prepares textures on [Dispatchers.IO],
 * manages GPU texture lifecycle, pauses rendering on lifecycle pause, and supports camera presets.
 */
@Composable
fun Product3DPreview(
    modelSource: ResolvedModelSource,
    textureFilePath: String?,
    customTextureUri: Uri? = null,
    productType: ProductType = ProductType.GENERIC,
    cameraPreset: CameraPreset = CameraPreset.THREE_QUARTER,
    presetTrigger: Int = 0,
    resetSignal: Int = 0,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val modelKey = when (modelSource) {
        is ResolvedModelSource.Asset -> "asset:${modelSource.path}"
        is ResolvedModelSource.Local -> "local:${modelSource.path}"
    }
    val modelPath = when (modelSource) {
        is ResolvedModelSource.Asset -> modelSource.path
        is ResolvedModelSource.Local -> modelSource.path
    }
    val textureKey = when {
        customTextureUri != null -> "uri:$customTextureUri"
        !textureFilePath.isNullOrBlank() -> "file:$textureFilePath"
        else -> "none"
    }

    var assetExists by remember(modelKey) { mutableStateOf<Boolean?>(null) }
    var preparedAssets by remember(modelKey) { mutableStateOf<PreparedPreviewAssets?>(null) }
    var loadError by remember(modelKey, textureKey) { mutableStateOf<String?>(null) }
    var activeHolder by remember { mutableStateOf<FilamentPreviewHolder?>(null) }

    val useMugLayout = productType == ProductType.CUP || TextureMapper.usesMugLayout(modelPath)
    val cameraProductType = if (useMugLayout) ProductType.CUP else productType

    LaunchedEffect(modelKey, textureKey, useMugLayout) {
        loadError = null
        val exists = withContext(Dispatchers.IO) {
            when (modelSource) {
                is ResolvedModelSource.Asset ->
                    runCatching { context.assets.open(modelSource.path).close(); true }.getOrDefault(false)
                is ResolvedModelSource.Local -> File(modelSource.path).exists()
            }
        }
        assetExists = exists
        if (!exists) return@LaunchedEffect

        val previousBuffer = preparedAssets?.takeIf { it.modelKey == modelKey }?.modelBuffer
        val loadedBuffer = previousBuffer ?: withContext(Dispatchers.IO) {
            runCatching {
                val bytes = when (modelSource) {
                    is ResolvedModelSource.Asset -> context.assets.open(modelSource.path).use { it.readBytes() }
                    is ResolvedModelSource.Local -> File(modelSource.path).inputStream().use { it.readBytes() }
                }
                ByteBuffer.wrap(bytes)
            }
        }.getOrElse { error ->
            loadError = error.message ?: "Failed to read 3D model"
            return@LaunchedEffect
        }

        val bitmap = when {
            customTextureUri != null -> TextureMapper.prepareBaseColorBitmapFromUri(
                context = context,
                uri = customTextureUri,
                useMugLayout = useMugLayout,
            )
            !textureFilePath.isNullOrBlank() && withContext(Dispatchers.IO) { File(textureFilePath).exists() } ->
                TextureMapper.prepareBaseColorBitmapFromFile(
                    localImagePath = textureFilePath,
                    useMugLayout = useMugLayout,
                )
            else -> null
        }

        preparedAssets = PreparedPreviewAssets(
            modelKey = modelKey,
            modelBuffer = loadedBuffer,
            textureKey = textureKey,
            textureBitmap = bitmap,
        )
    }

    DisposableEffect(lifecycleOwner, activeHolder) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> activeHolder?.startRendering()
                Lifecycle.Event.ON_PAUSE -> activeHolder?.stopRendering()
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    if (assetExists == false) {
        Box(modifier = modifier, contentAlignment = Alignment.Center) {
            val label = modelPath.substringAfterLast('/')
            Text(
                text = "3D model not available.\nAdd $label to assets/models/ or sync model.glb from Drive.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        return
    }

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

    val readyAssets = preparedAssets
    if (readyAssets == null || readyAssets.modelKey != modelKey) {
        Box(modifier = modifier, contentAlignment = Alignment.Center) {
            CircularProgressIndicator()
        }
        return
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
            val holder = FilamentPreviewHolder(modelViewer, manipulator)
            surfaceView.setTag(HOLDER_TAG_KEY, holder)
            activeHolder = holder
            surfaceView
        },
        update = { surfaceView ->
            val holder = surfaceView.getTag(HOLDER_TAG_KEY) as? FilamentPreviewHolder ?: return@AndroidView
            activeHolder = holder
            runCatching {
                holder.updateAssets(
                    assets = readyAssets,
                    productType = cameraProductType,
                    cameraPreset = cameraPreset,
                )
                if (presetTrigger > holder.lastPresetTrigger) {
                    holder.lastPresetTrigger = presetTrigger
                    holder.applyPreset(cameraPreset, cameraProductType)
                }
                if (resetSignal > holder.lastResetSignal) {
                    holder.lastResetSignal = resetSignal
                    holder.resetView(cameraProductType)
                }
            }.onFailure { error ->
                loadError = error.message ?: "Failed to render 3D model"
                holder.stopRendering()
            }
        },
        onRelease = { surfaceView ->
            val holder = surfaceView.getTag(HOLDER_TAG_KEY) as? FilamentPreviewHolder
            holder?.release()
            if (activeHolder === holder) activeHolder = null
            surfaceView.setTag(HOLDER_TAG_KEY, null)
        },
    )
}

private class FilamentPreviewHolder(
    private val modelViewer: ModelViewer,
    private val manipulator: Manipulator,
) {
    var lastResetSignal = 0
    var lastPresetTrigger = 0
    private var loadedModelKey: String? = null
    private var loadedTextureKey: String? = null
    private var baseTransform: FloatArray? = null
    private var activeTexture: Texture? = null
    private var rendering = false
    private var choreographer: Choreographer? = null

    private val frameCallback: Choreographer.FrameCallback = object : Choreographer.FrameCallback {
        override fun doFrame(frameTimeNanos: Long) {
            if (!rendering) return
            choreographer?.postFrameCallback(this)
            runCatching { modelViewer.render(frameTimeNanos) }
        }
    }

    fun updateAssets(
        assets: PreparedPreviewAssets,
        productType: ProductType,
        cameraPreset: CameraPreset,
    ) {
        val modelChanged = assets.modelKey != loadedModelKey
        if (modelChanged) {
            loadedModelKey = assets.modelKey
            loadedTextureKey = null
            assets.modelBuffer.rewind()
            modelViewer.loadModelGlb(assets.modelBuffer)
            modelViewer.transformToUnitCube()
            captureBaseTransform()
            PreviewCamera.applyPreset(modelViewer, manipulator, baseTransform, cameraPreset, productType)
        }

        if (modelChanged || assets.textureKey != loadedTextureKey) {
            loadedTextureKey = assets.textureKey
            assets.textureBitmap?.let { bitmap ->
                activeTexture = TextureMapper.applyPreparedTexture(
                    engine = modelViewer.engine,
                    modelViewer = modelViewer,
                    bitmap = bitmap,
                    previousTexture = activeTexture,
                )
            }
        }
        startRendering()
    }

    fun applyPreset(preset: CameraPreset, productType: ProductType) {
        PreviewCamera.applyPreset(modelViewer, manipulator, baseTransform, preset, productType)
    }

    fun resetView(productType: ProductType) {
        PreviewCamera.applyPreset(
            modelViewer = modelViewer,
            manipulator = manipulator,
            baseTransform = baseTransform,
            preset = CameraPreset.THREE_QUARTER,
            productType = productType,
        )
    }

    private fun captureBaseTransform() {
        val root = modelViewer.asset?.root ?: return
        val tm = modelViewer.engine.transformManager
        val instance = tm.getInstance(root)
        if (instance != 0) {
            val matrix = FloatArray(16)
            tm.getTransform(instance, matrix)
            baseTransform = matrix
        }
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

    fun release() {
        stopRendering()
        activeTexture?.let { texture ->
            runCatching { modelViewer.engine.destroyTexture(texture) }
        }
        activeTexture = null
    }
}
