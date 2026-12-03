package com.dracos.presentation.preview3d

import android.opengl.Matrix
import com.dracos.domain.model.ProductType
import com.google.android.filament.utils.Manipulator
import com.google.android.filament.utils.ModelViewer

private const val TARGET_X = 0.0f
private const val TARGET_Y = 0.0f
private const val TARGET_Z = -4.0f

enum class CameraPreset(val label: String) {
    THREE_QUARTER("3/4"),
    FRONT("Front"),
    SIDE("Side"),
    TOP("Top"),
}

/**
 * Default orbit positions and camera presets tuned for each product shape.
 */
object PreviewCamera {

    fun createManipulator(width: Int, height: Int, productType: ProductType): Manipulator {
        val (homeX, homeY, homeZ) = homePosition(productType)
        return Manipulator.Builder()
            .targetPosition(TARGET_X, TARGET_Y, TARGET_Z)
            .orbitHomePosition(homeX, homeY, homeZ)
            .viewport(width.coerceAtLeast(1), height.coerceAtLeast(1))
            .zoomSpeed(0.1f)
            .orbitSpeed(0.005f, 0.005f)
            .mapMinDistance(-8f)
            .build(Manipulator.Mode.ORBIT)
    }

    fun resetToHome(manipulator: Manipulator) {
        manipulator.jumpToBookmark(manipulator.homeBookmark)
    }

    fun applyPreset(
        modelViewer: ModelViewer,
        manipulator: Manipulator,
        baseTransform: FloatArray?,
        preset: CameraPreset,
        productType: ProductType,
    ) {
        resetToHome(manipulator)
        val assetRoot = modelViewer.asset?.root ?: return
        val base = baseTransform ?: return
        val tm = modelViewer.engine.transformManager
        val instance = tm.getInstance(assetRoot)
        if (instance == 0) return

        val (yawDeg, pitchDeg) = presetAngles(preset, productType)
        if (yawDeg == 0f && pitchDeg == 0f) {
            tm.setTransform(instance, base)
            return
        }

        val pivot = FloatArray(16)
        Matrix.setIdentityM(pivot, 0)
        Matrix.translateM(pivot, 0, TARGET_X, TARGET_Y, TARGET_Z)
        Matrix.rotateM(pivot, 0, yawDeg, 0f, 1f, 0f)
        Matrix.rotateM(pivot, 0, pitchDeg, 1f, 0f, 0f)
        Matrix.translateM(pivot, 0, -TARGET_X, -TARGET_Y, -TARGET_Z)

        val finalMatrix = FloatArray(16)
        Matrix.multiplyMM(finalMatrix, 0, pivot, 0, base, 0)
        tm.setTransform(instance, finalMatrix)
    }

    private fun presetAngles(preset: CameraPreset, productType: ProductType): Pair<Float, Float> =
        when (preset) {
            CameraPreset.THREE_QUARTER -> 0f to 0f
            CameraPreset.FRONT -> when (productType) {
                ProductType.CUP -> -28f to -5f
                else -> 0f to -5f
            }
            CameraPreset.SIDE -> 90f to 0f
            CameraPreset.TOP -> 0f to 52f
        }

    private fun homePosition(productType: ProductType): Triple<Float, Float, Float> = when (productType) {
        ProductType.CUP -> Triple(1.2f, 0.45f, 0.85f)
        ProductType.SHIRT -> Triple(0.0f, 0.35f, 1.25f)
        ProductType.PENCIL -> Triple(0.9f, 0.25f, 1.0f)
        ProductType.GENERIC -> Triple(0.5f, 0.35f, 1.15f)
    }
}
