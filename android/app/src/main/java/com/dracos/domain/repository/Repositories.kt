package com.dracos.domain.repository

import android.content.Intent
import com.dracos.domain.model.CatalogNode
import com.dracos.domain.model.ProductItem
import com.dracos.domain.model.SyncResult
import kotlinx.coroutines.flow.Flow

interface CatalogRepository {
    fun observeRootNodes(): Flow<List<CatalogNode>>
    fun observeChildNodes(parentId: String): Flow<List<CatalogNode>>
    fun observeProductsInFolder(folderDriveId: String): Flow<List<ProductItem>>
    fun observeAllProducts(): Flow<List<ProductItem>>
    fun observeFavoriteProducts(): Flow<List<ProductItem>>
    fun observeProductById(productId: String): Flow<ProductItem?>
    suspend fun setFavorite(productId: String, isFavorite: Boolean)
    suspend fun getProductById(productId: String): ProductItem?
    suspend fun getNodeByDriveId(driveId: String): CatalogNode?
}

interface SyncRepository {
    fun observeLastSyncTime(): Flow<Long?>
    suspend fun syncIncremental(): Result<SyncResult>
    suspend fun syncFull(): Result<SyncResult>
    suspend fun scheduleBackgroundSync()
    suspend fun cancelBackgroundSync()
}

interface AuthRepository {
    suspend fun isSignedIn(): Boolean
    suspend fun getAccessToken(): Result<String>
    suspend fun requestSignIn(): Result<AuthSignInRequest>
    fun completeSignInFromIntent(data: Intent?): Result<Unit>
    suspend fun signOut()
}

interface DriveConfigRepository {
    fun observeRootFolderId(): Flow<String>
    suspend fun getRootFolderId(): String
    suspend fun setRootFolderId(rawInput: String): Result<String>
    suspend fun resetRootFolderId()
}
