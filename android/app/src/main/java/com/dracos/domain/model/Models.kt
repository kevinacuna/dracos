package com.dracos.domain.model

/**
 * A node in the Drive folder tree. Can be a category (has children) or leaf folder (has products).
 * Depth is unlimited — navigation is built recursively from parentId links.
 */
data class CatalogNode(
    val id: String,
    val driveId: String,
    val name: String,
    val parentId: String?,
    val depth: Int,
    val path: String,
    val modifiedTime: Long,
    val childCount: Int = 0,
    val productCount: Int = 0,
)

/**
 * A printable design file synced from Drive.
 */
data class ProductItem(
    val id: String,
    val driveFileId: String,
    val name: String,
    val parentFolderId: String,
    val fullPath: String,
    val mimeType: String,
    val modifiedTime: Long,
    val localPath: String?,
    val thumbnailPath: String?,
    val downloadState: DownloadState,
    val productType: ProductType,
    val modelAsset: String = ProductType.GENERIC.modelAsset,
    val modelLocalPath: String? = null,
    val isFavorite: Boolean = false,
) {
    fun resolvedModelSource(): ResolvedModelSource {
        val local = modelLocalPath?.takeIf { java.io.File(it).exists() }
        if (local != null) return ResolvedModelSource.Local(local)
        return ResolvedModelSource.Asset(modelAsset)
    }
}

sealed interface ResolvedModelSource {
    data class Asset(val path: String) : ResolvedModelSource
    data class Local(val path: String) : ResolvedModelSource
}

enum class DownloadState {
    PENDING,
    DOWNLOADING,
    CACHED,
    FAILED,
}

enum class ProductType(val modelAsset: String) {
    CUP("models/cup.glb"),
    SHIRT("models/shirt.glb"),
    PENCIL("models/pencil.glb"),
    GENERIC("models/generic.glb"),
    ;

    companion object {
        fun fromPath(path: String): ProductType = when {
            path.contains("/cups", ignoreCase = true) ||
                path.contains("/cup", ignoreCase = true) ||
                path.contains("/tazas", ignoreCase = true) ||
                path.contains("/taza", ignoreCase = true) -> CUP
            path.contains("/shirts", ignoreCase = true) ||
                path.contains("/shirt", ignoreCase = true) ||
                path.contains("/camisas", ignoreCase = true) ||
                path.contains("/camisa", ignoreCase = true) -> SHIRT
            path.contains("/pencils", ignoreCase = true) ||
                path.contains("/pencil", ignoreCase = true) ||
                path.contains("/lapices", ignoreCase = true) ||
                path.contains("/lapiz", ignoreCase = true) -> PENCIL
            else -> GENERIC
        }
    }
}

/** UI navigation section built from folder tree. */
data class NavigationSection(
    val node: CatalogNode,
    val subsections: List<NavigationSection> = emptyList(),
    val products: List<ProductItem> = emptyList(),
)

data class SyncResult(
    val added: Int,
    val updated: Int,
    val deleted: Int,
    val errors: List<SyncError> = emptyList(),
    val timestamp: Long = System.currentTimeMillis(),
)

data class SyncError(
    val driveFileId: String?,
    val message: String,
    val retryable: Boolean = true,
)

sealed class SyncState {
    data object Idle : SyncState()
    data object Syncing : SyncState()
    data class Success(val result: SyncResult) : SyncState()
    data class Info(val message: String) : SyncState()
    data class Error(val message: String, val retryable: Boolean) : SyncState()
}
