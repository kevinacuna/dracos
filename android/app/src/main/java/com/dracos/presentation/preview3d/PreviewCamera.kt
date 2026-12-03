package com.dracos.presentation.preview3d

import com.dracos.domain.model.ProductType
import com.google.android.filament.utils.Manipulator

private const val TARGET_X = 0.0f
private const val TARGET_Y = 0.0f
private const val TARGET_Z = -4.0f

/**
 * Default orbit positions tuned to show the printable surface for each product shape.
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

    private fun homePosition(productType: ProductType): Triple<Float, Float, Float> = when (productType) {
        ProductType.CUP -> Triple(1.2f, 0.45f, 0.85f)
        ProductType.SHIRT -> Triple(0.0f, 0.35f, 1.25f)
        ProductType.PENCIL -> Triple(0.9f, 0.25f, 1.0f)
        ProductType.GENERIC -> Triple(0.5f, 0.35f, 1.15f)
    }
}
