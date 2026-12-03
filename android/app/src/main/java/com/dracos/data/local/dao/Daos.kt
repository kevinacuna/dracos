package com.dracos.data.local.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import com.dracos.data.local.entity.CatalogNodeEntity
import com.dracos.data.local.entity.ProductEntity
import com.dracos.data.local.entity.SyncQueueEntity
import com.dracos.data.local.entity.SyncStateEntity
import kotlinx.coroutines.flow.Flow

@Dao
interface CatalogNodeDao {
    @Query("SELECT * FROM catalog_nodes WHERE parentDriveId = :parentId ORDER BY name")
    fun observeChildNodes(parentId: String): Flow<List<CatalogNodeEntity>>

    @Query("SELECT * FROM catalog_nodes WHERE driveId = :driveId LIMIT 1")
    suspend fun getByDriveId(driveId: String): CatalogNodeEntity?

    @Query("SELECT driveId FROM catalog_nodes")
    suspend fun getAllDriveIds(): List<String>

    @Query("SELECT * FROM catalog_nodes")
    suspend fun getAllNodes(): List<CatalogNodeEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(nodes: List<CatalogNodeEntity>)

    @Query("DELETE FROM catalog_nodes WHERE driveId NOT IN (:activeIds)")
    suspend fun deleteNotIn(activeIds: List<String>)

    @Query("DELETE FROM catalog_nodes")
    suspend fun deleteAll()
}

@Dao
interface ProductDao {
    @Query("SELECT * FROM products WHERE parentFolderDriveId = :folderId ORDER BY name")
    fun observeByFolder(folderId: String): Flow<List<ProductEntity>>

    @Query("SELECT * FROM products ORDER BY name")
    fun observeAll(): Flow<List<ProductEntity>>

    @Query("SELECT * FROM products WHERE isFavorite = 1 ORDER BY name")
    fun observeFavorites(): Flow<List<ProductEntity>>

    @Query("UPDATE products SET isFavorite = :isFavorite WHERE productId = :id")
    suspend fun setFavorite(id: String, isFavorite: Boolean)

    @Query("SELECT * FROM products WHERE productId = :id LIMIT 1")
    suspend fun getById(id: String): ProductEntity?

    @Query("SELECT * FROM products WHERE productId = :id LIMIT 1")
    fun observeById(id: String): Flow<ProductEntity?>

    @Query("SELECT * FROM products WHERE driveFileId = :driveFileId LIMIT 1")
    suspend fun getByDriveFileId(driveFileId: String): ProductEntity?

    @Query("SELECT * FROM products WHERE fullPath LIKE :prefix || '%'")
    suspend fun getAllWithFullPathPrefix(prefix: String): List<ProductEntity>

    @Query("SELECT driveFileId, modifiedTime FROM products")
    suspend fun getAllDriveIdsWithModifiedTime(): List<DriveModifiedTime>

    @Query("SELECT COUNT(*) FROM products")
    suspend fun countAll(): Int

    @Query("SELECT parentFolderDriveId, COUNT(*) AS count FROM products GROUP BY parentFolderDriveId")
    suspend fun countByParentFolder(): List<ParentFolderCount>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(products: List<ProductEntity>)

    @Query("DELETE FROM products WHERE driveFileId NOT IN (:activeIds)")
    suspend fun deleteNotIn(activeIds: List<String>)

    @Query("DELETE FROM products WHERE driveFileId = :driveFileId")
    suspend fun deleteByDriveFileId(driveFileId: String)

    @Query("UPDATE products SET downloadState = :state, localPath = :localPath WHERE productId = :id")
    suspend fun updateDownloadState(id: String, state: String, localPath: String?)

    @Query("UPDATE products SET thumbnailPath = :path WHERE productId = :id")
    suspend fun updateThumbnail(id: String, path: String)
}

data class DriveModifiedTime(
    val driveFileId: String,
    val modifiedTime: Long,
)

data class ParentFolderCount(
    val parentFolderDriveId: String,
    val count: Int,
)

@Dao
interface SyncStateDao {
    @Query("SELECT * FROM sync_state WHERE id = 1 LIMIT 1")
    fun observe(): Flow<SyncStateEntity?>

    @Query("SELECT * FROM sync_state WHERE id = 1 LIMIT 1")
    suspend fun get(): SyncStateEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(state: SyncStateEntity)
}

@Dao
interface SyncQueueDao {
    @Query("SELECT * FROM sync_queue ORDER BY COALESCE(lastAttempt, 0) ASC, queueId ASC LIMIT :limit")
    suspend fun peek(limit: Int = 50): List<SyncQueueEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun enqueue(items: List<SyncQueueEntity>)

    @Query("DELETE FROM sync_queue WHERE queueId = :id")
    suspend fun dequeue(id: Long)

    @Query("UPDATE sync_queue SET retryCount = retryCount + 1, lastAttempt = :time, errorMessage = :error WHERE queueId = :id")
    suspend fun markFailed(id: Long, time: Long, error: String)
}

@Dao
interface CatalogDatabaseWipe {
    @Transaction
    suspend fun wipeAll(
        catalogNodeDao: CatalogNodeDao,
        productDao: ProductDao,
    ) {
        catalogNodeDao.deleteAll()
        productDao.deleteNotIn(emptyList())
    }
}
