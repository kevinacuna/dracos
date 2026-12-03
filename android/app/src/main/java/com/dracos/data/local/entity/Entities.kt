package com.dracos.data.local.entity

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
    tableName = "catalog_nodes",
    indices = [
        Index("parentDriveId"),
        Index("driveId", unique = true),
    ],
)
data class CatalogNodeEntity(
    @PrimaryKey val driveId: String,
    val name: String,
    val parentDriveId: String?,
    val depth: Int,
    val path: String,
    val modifiedTime: Long,
    val childCount: Int,
    val productCount: Int,
    val modelLocalPath: String? = null,
    val syncedAt: Long,
)

@Entity(
    tableName = "products",
    indices = [
        Index("parentFolderDriveId"),
        Index("driveFileId", unique = true),
        Index("productId", unique = true),
        Index("modifiedTime"),
    ],
)
data class ProductEntity(
    @PrimaryKey val productId: String,
    val driveFileId: String,
    val name: String,
    val parentFolderDriveId: String,
    val fullPath: String,
    val mimeType: String,
    val modifiedTime: Long,
    val localPath: String?,
    val thumbnailPath: String?,
    val downloadState: String,
    val productType: String,
    val modelAsset: String = "models/generic.glb",
    val modelLocalPath: String? = null,
    val isFavorite: Boolean = false,
    val syncedAt: Long,
)

@Entity(tableName = "sync_state")
data class SyncStateEntity(
    @PrimaryKey val id: Int = SINGLETON_ID,
    val lastFullSyncTime: Long?,
    val lastIncrementalSyncTime: Long?,
    val driveChangeToken: String?,
    val lastError: String?,
) {
    companion object {
        const val SINGLETON_ID = 1
    }
}

@Entity(
    tableName = "sync_queue",
    indices = [Index("driveFileId", unique = true)],
)
data class SyncQueueEntity(
    @PrimaryKey(autoGenerate = true) val queueId: Long = 0,
    val driveFileId: String,
    val operation: String,
    val retryCount: Int = 0,
    val lastAttempt: Long? = null,
    val errorMessage: String? = null,
)
