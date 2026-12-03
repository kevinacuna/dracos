package com.dracos.presentation.navigation

import kotlinx.serialization.Serializable

/**
 * Type-safe routes derived from Drive folder driveIds.
 * Unlimited depth: each folder click pushes [CatalogRoute.Folder].
 */
sealed interface CatalogRoute {
    @Serializable
    data object Landing : CatalogRoute

    @Serializable
    data object Root : CatalogRoute

    @Serializable
    data class Folder(
        val driveId: String,
        val title: String,
    ) : CatalogRoute

    @Serializable
    data class ProductDetail(
        val productId: String,
    ) : CatalogRoute
}

fun catalogRouteKey(route: CatalogRoute): String = when (route) {
    CatalogRoute.Landing -> "landing"
    CatalogRoute.Root -> "root"
    is CatalogRoute.Folder -> "folder_${route.driveId}"
    is CatalogRoute.ProductDetail -> "product_${route.productId}"
}
