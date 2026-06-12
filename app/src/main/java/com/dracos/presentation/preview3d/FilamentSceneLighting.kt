package com.dracos.presentation.preview3d

import android.content.Context
import com.google.android.filament.EntityManager
import com.google.android.filament.LightManager
import com.google.android.filament.View
import com.google.android.filament.Colors
import com.google.android.filament.utils.KTX1Loader
import com.google.android.filament.utils.ModelViewer
import java.nio.ByteBuffer

/**
 * Configures multi-source lighting so GLB previews (cup, shirt, generic) stay readable on device.
 *
 * - Image-based lighting + skybox from bundled KTX environment maps
 * - Key / fill / rim directional lights from different angles
 * - Tuned view post-processing (FXAA, ambient occlusion)
 */
object FilamentSceneLighting {

    private const val ENV_FOLDER = "envs/default_env"
    private const val IBL_ASSET = "$ENV_FOLDER/default_env_ibl.ktx"
    private const val SKYBOX_ASSET = "$ENV_FOLDER/default_env_skybox.ktx"
    private const val IBL_INTENSITY = 45_000f

    fun setup(context: Context, modelViewer: ModelViewer): LightingHandles {
        configureView(modelViewer)
        tuneKeyLight(modelViewer)
        val extraLights = addFillLights(modelViewer)
        val environment = loadEnvironment(context, modelViewer)
        return LightingHandles(extraLights = extraLights, environment = environment)
    }

    private fun configureView(modelViewer: ModelViewer) {
        modelViewer.view.apply {
            antiAliasing = View.AntiAliasing.FXAA
            ambientOcclusionOptions = ambientOcclusionOptions.apply {
                enabled = true
                intensity = 0.45f
            }
            bloomOptions = bloomOptions.apply {
                enabled = false
            }
            renderQuality = renderQuality.apply {
                hdrColorBuffer = View.QualityLevel.MEDIUM
            }
        }
        modelViewer.camera.setExposure(16.0f, 1.0f / 125.0f, 100.0f)
    }

    private fun tuneKeyLight(modelViewer: ModelViewer) {
        val engine = modelViewer.engine
        val lightManager = engine.lightManager
        val key = lightManager.getInstance(modelViewer.light)
        val (r, g, b) = Colors.cct(6_500.0f)
        lightManager.setColor(key, r, g, b)
        lightManager.setIntensity(key, 95_000f)
        lightManager.setDirection(key, -0.35f, -0.85f, -0.38f)
    }

    private fun addFillLights(modelViewer: ModelViewer): IntArray {
        val engine = modelViewer.engine
        val scene = modelViewer.scene
        val specs = listOf(
            // Soft fill from camera-left
            LightSpec(direction = floatArrayOf(0.75f, -0.25f, 0.6f), intensity = 28_000f, cct = 6_000f),
            // Back/rim light for edge separation
            LightSpec(direction = floatArrayOf(-0.2f, 0.15f, -0.95f), intensity = 38_000f, cct = 7_000f),
            // Warm bounce from below-front
            LightSpec(direction = floatArrayOf(0.1f, 0.55f, 0.45f), intensity = 16_000f, cct = 4_500f),
        )

        val entities = IntArray(specs.size)
        specs.forEachIndexed { index, spec ->
            val entity = EntityManager.get().create()
            val (r, g, b) = Colors.cct(spec.cct)
            LightManager.Builder(LightManager.Type.DIRECTIONAL)
                .color(r, g, b)
                .intensity(spec.intensity)
                .direction(spec.direction[0], spec.direction[1], spec.direction[2])
                .castShadows(false)
                .build(engine, entity)
            scene.addEntity(entity)
            entities[index] = entity
        }
        return entities
    }

    private fun loadEnvironment(context: Context, modelViewer: ModelViewer): EnvironmentHandles? {
        return runCatching {
            val engine = modelViewer.engine
            val scene = modelViewer.scene

            val iblBuffer = readAsset(context, IBL_ASSET)
            val skyboxBuffer = readAsset(context, SKYBOX_ASSET)

            val indirectLight = KTX1Loader.createIndirectLight(engine, iblBuffer).also {
                it.intensity = IBL_INTENSITY
            }
            val skybox = KTX1Loader.createSkybox(engine, skyboxBuffer)

            scene.indirectLight = indirectLight
            scene.skybox = skybox

            EnvironmentHandles(indirectLight = indirectLight, skybox = skybox)
        }.getOrNull()
    }

    private fun readAsset(context: Context, path: String): ByteBuffer {
        context.assets.open(path).use { stream ->
            return ByteBuffer.wrap(stream.readBytes())
        }
    }

    private data class LightSpec(
        val direction: FloatArray,
        val intensity: Float,
        val cct: Float,
    )

    data class EnvironmentHandles(
        val indirectLight: com.google.android.filament.IndirectLight,
        val skybox: com.google.android.filament.Skybox,
    )

    data class LightingHandles(
        val extraLights: IntArray,
        val environment: EnvironmentHandles?,
    )
}
