package com.dracos.data.sync

import com.dracos.BuildConfig
import com.dracos.data.local.DesignFileStorage
import com.dracos.data.local.dao.CatalogNodeDao
import com.dracos.data.local.dao.ProductDao
import com.dracos.data.local.dao.SyncQueueDao
import com.dracos.data.local.dao.SyncStateDao
import com.dracos.data.local.entity.CatalogNodeEntity
import com.dracos.data.local.entity.ProductEntity
import com.dracos.data.local.entity.SyncQueueEntity
import com.dracos.data.local.entity.SyncStateEntity
import com.dracos.data.remote.drive.DriveApiErrors
import com.dracos.data.remote.drive.DriveFile
import com.dracos.data.remote.drive.GoogleDriveRemoteDataSource
import com.dracos.data.remote.drive.parseModifiedTimeMillis
import com.dracos.domain.model.DownloadState
import com.dracos.domain.model.ProductType
import com.dracos.domain.model.SyncError
import com.dracos.domain.model.SyncResult
import com.dracos.domain.repository.AuthRepository
import com.dracos.domain.util.DriveFolderId
import com.dracos.domain.util.ProductIdGenerator
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Offline-first incremental sync engine.
 *
 * ## Algorithm
 * 1. UI always reads Room — never blocks on network.
 * 2. On sync trigger:
 *    a. If no change token → full tree crawl under root folder.
 *    b. Else → Drive Changes API since token, merge deltas.
 * 3. For each image file, compare [modifiedTime] with local row:
 *    - New driveFileId → INSERT + enqueue download
 *    - Higher modifiedTime → UPDATE metadata + re-download if needed
 *    - Missing from remote set → DELETE local row + delete file
 * 4. Downloads run through retry queue with exponential backoff (worker handles retries).
 * 5. Persist new change token + sync timestamp.
 */
@Singleton
class SyncEngine @Inject constructor(
    private val driveRemote: GoogleDriveRemoteDataSource,
    private val authRepository: AuthRepository,
    private val catalogNodeDao: CatalogNodeDao,
    private val productDao: ProductDao,
    private val syncStateDao: SyncStateDao,
    private val syncQueueDao: SyncQueueDao,
    private val fileStorage: DesignFileStorage,
) {
    suspend fun syncIncremental(): Result<SyncResult> = withContext(Dispatchers.IO) {
        val tokenResult = authRepository.getAccessToken()
        if (tokenResult.isFailure) {
            return@withContext Result.failure(
                tokenResult.exceptionOrNull() ?: IllegalStateException("Not authenticated"),
            )
        }
        val accessToken = tokenResult.getOrThrow()
        val rootId = DriveFolderId.normalize(BuildConfig.DRIVE_ROOT_FOLDER_ID)
        val syncState = syncStateDao.get() ?: SyncStateEntity(
            lastFullSyncTime = null,
            lastIncrementalSyncTime = null,
            driveChangeToken = null,
            lastError = null,
        )

        val sharedDriveId = driveRemote.resolveRootFolder(accessToken, rootId).getOrElse { error ->
            return@withContext Result.failure(
                Exception(DriveApiErrors.toUserMessage(error), error),
            )
        }

        runCatching {
            syncWithRecovery(accessToken, rootId, sharedDriveId, syncState)
        }.also { result ->
            result.onFailure { error ->
                syncStateDao.upsert(
                    (syncStateDao.get() ?: SyncStateEntity(
                        lastFullSyncTime = null,
                        lastIncrementalSyncTime = null,
                        driveChangeToken = null,
                        lastError = null,
                    ))
                        .copy(lastError = DriveApiErrors.toUserMessage(error)),
                )
            }
        }.fold(
            onSuccess = { Result.success(it) },
            onFailure = { error ->
                Result.failure(Exception(DriveApiErrors.toUserMessage(error), error))
            },
        )
    }

    private suspend fun syncWithRecovery(
        accessToken: String,
        rootId: String,
        sharedDriveId: String?,
        syncState: SyncStateEntity,
    ): SyncResult {
        if (syncState.driveChangeToken.isNullOrBlank() || needsFullResync(rootId)) {
            return performFullSync(accessToken, rootId, sharedDriveId)
        }
        return try {
            performIncrementalSync(accessToken, rootId, syncState, sharedDriveId)
        } catch (error: Exception) {
            if (DriveApiErrors.isStaleChangeToken(error)) {
                performFullSync(accessToken, rootId, sharedDriveId)
            } else {
                throw error
            }
        }
    }

    /** Detects catalogs built only from shallow incremental updates (nested tree never crawled). */
    private suspend fun needsFullResync(rootId: String): Boolean {
        val nodes = catalogNodeDao.getAllNodes()
        if (nodes.isEmpty()) return false
        return nodes.any { it.path.contains(rootId) }
    }

    private suspend fun performFullSync(
        accessToken: String,
        rootId: String,
        sharedDriveId: String?,
    ): SyncResult {
        val snapshot = driveRemote.fetchAllUnderRoot(accessToken, rootId).getOrThrow()
        val tree = FolderTreeBuilder.build(snapshot.rootFolderId, snapshot.files)

        val now = System.currentTimeMillis()
        catalogNodeDao.upsertAll(tree.nodes.map { it.copy(syncedAt = now) })

        val products = tree.imageFiles.map { file ->
            val existing = productDao.getByDriveFileId(file.id)
            buildProductEntity(file, tree.pathByDriveId, existing)
        }
        productDao.upsertAll(products)

        val activeFileIds = products.map { it.driveFileId }
        val stale = productDao.getAllDriveIdsWithModifiedTime()
            .filter { it.driveFileId !in activeFileIds }
        stale.forEach { row ->
            productDao.getByDriveFileId(row.driveFileId)?.localPath?.let { fileStorage.deleteDesign(it) }
        }
        productDao.deleteNotIn(activeFileIds.ifEmpty { listOf("__none__") })
        catalogNodeDao.deleteNotIn(tree.nodes.map { it.driveId }.ifEmpty { listOf("__none__") })
        refreshFolderCounts()

        val downloadQueue = products
            .filter { it.downloadState != DownloadState.CACHED.name }
            .map { SyncQueueEntity(driveFileId = it.driveFileId, operation = OP_DOWNLOAD) }
        syncQueueDao.enqueue(downloadQueue)

        val pageToken = driveRemote.getStartPageToken(accessToken, sharedDriveId).getOrThrow()
        syncStateDao.upsert(
            SyncStateEntity(
                lastFullSyncTime = now,
                lastIncrementalSyncTime = now,
                driveChangeToken = pageToken,
                lastError = null,
            ),
        )

        return SyncResult(
            added = products.size,
            updated = 0,
            deleted = stale.size,
        )
    }

    private suspend fun performIncrementalSync(
        accessToken: String,
        rootId: String,
        syncState: SyncStateEntity,
        sharedDriveId: String?,
    ): SyncResult {
        val knownFolders = (catalogNodeDao.getAllDriveIds() + rootId).toMutableSet()

        var added = 0
        var updated = 0
        var deleted = 0
        val errors = mutableListOf<SyncError>()

        val batch = driveRemote.fetchChangesSince(
            accessToken,
            syncState.driveChangeToken!!,
            rootId,
            knownFolders,
            sharedDriveId,
        ).getOrThrow()

        for (change in batch.changes) {
            if (change.removed) {
                val fileId = change.fileId ?: continue
                val existing = productDao.getByDriveFileId(fileId)
                if (existing != null) {
                    fileStorage.deleteDesign(existing.localPath)
                    productDao.deleteByDriveFileId(fileId)
                    deleted++
                }
                continue
            }
            val file = change.file ?: continue
            if (!file.isFolder) continue

            val path = resolvePath(file, rootId)
            catalogNodeDao.upsertAll(
                listOf(
                    CatalogNodeEntity(
                        driveId = file.id,
                        name = file.name,
                        parentDriveId = file.parents?.firstOrNull(),
                        depth = path.count { it == '/' },
                        path = path,
                        modifiedTime = file.parseModifiedTimeMillis(),
                        childCount = 0,
                        productCount = 0,
                        syncedAt = System.currentTimeMillis(),
                    ),
                ),
            )
            knownFolders.add(file.id)
            added++
        }

        for (change in batch.changes) {
            if (change.removed || change.file?.isImage != true) continue
            val file = change.file
            val path = resolvePath(file, rootId)
            val segments = path.split('/').filter { it.isNotBlank() }
            val folders = segments.dropLast(1)
            val productId = ProductIdGenerator.generate(folders, file.name)
            val existing = productDao.getByDriveFileId(file.id)
            val remoteModified = file.parseModifiedTimeMillis()

            val entity = ProductEntity(
                productId = productId,
                driveFileId = file.id,
                name = file.name,
                parentFolderDriveId = file.parents?.firstOrNull() ?: rootId,
                fullPath = path,
                mimeType = file.mimeType,
                modifiedTime = remoteModified,
                localPath = existing?.localPath,
                thumbnailPath = existing?.thumbnailPath,
                downloadState = if (existing != null && existing.modifiedTime >= remoteModified && existing.localPath != null) {
                    DownloadState.CACHED.name
                } else {
                    DownloadState.PENDING.name
                },
                productType = ProductType.fromPath(path).name,
                syncedAt = System.currentTimeMillis(),
            )
            productDao.upsertAll(listOf(entity))

            if (existing == null) {
                added++
                syncQueueDao.enqueue(
                    listOf(SyncQueueEntity(driveFileId = file.id, operation = OP_DOWNLOAD)),
                )
            } else if (existing.modifiedTime < remoteModified) {
                updated++
                syncQueueDao.enqueue(
                    listOf(SyncQueueEntity(driveFileId = file.id, operation = OP_DOWNLOAD)),
                )
            }
        }

        refreshFolderCounts()

        syncStateDao.upsert(
            syncState.copy(
                lastIncrementalSyncTime = System.currentTimeMillis(),
                driveChangeToken = batch.newStartPageToken,
                lastError = null,
            ),
        )

        return SyncResult(added = added, updated = updated, deleted = deleted, errors = errors)
    }

    suspend fun processAllDownloads(accessToken: String, batchSize: Int = 20): List<SyncError> {
        val allErrors = mutableListOf<SyncError>()
        while (syncQueueDao.peek(1).isNotEmpty()) {
            val batchErrors = processDownloadQueue(accessToken, batchSize)
            allErrors.addAll(batchErrors)
            if (batchErrors.isEmpty()) break
        }
        return allErrors
    }

    suspend fun processDownloadQueue(accessToken: String, maxItems: Int = 10): List<SyncError> {
        val errors = mutableListOf<SyncError>()
        val queue = syncQueueDao.peek(maxItems)

        for (item in queue) {
            if (item.operation != OP_DOWNLOAD) {
                syncQueueDao.dequeue(item.queueId)
                continue
            }
            val product = productDao.getByDriveFileId(item.driveFileId)
            if (product == null) {
                syncQueueDao.dequeue(item.queueId)
                continue
            }

            productDao.updateDownloadState(product.productId, DownloadState.DOWNLOADING.name, product.localPath)

            val downloadResult = driveRemote.downloadFile(accessToken, product.driveFileId)
            if (downloadResult.isSuccess) {
                val file = fileStorage.saveDesign(
                    com.dracos.domain.model.ProductItem(
                        id = product.productId,
                        driveFileId = product.driveFileId,
                        name = product.name,
                        parentFolderId = product.parentFolderDriveId,
                        fullPath = product.fullPath,
                        mimeType = product.mimeType,
                        modifiedTime = product.modifiedTime,
                        localPath = null,
                        thumbnailPath = product.thumbnailPath,
                        downloadState = DownloadState.DOWNLOADING,
                        productType = ProductType.valueOf(product.productType),
                    ),
                    downloadResult.getOrThrow(),
                )
                productDao.updateDownloadState(product.productId, DownloadState.CACHED.name, file.absolutePath)
                syncQueueDao.dequeue(item.queueId)
            } else {
                val error = downloadResult.exceptionOrNull()?.message ?: "Download failed"
                if (item.retryCount >= MAX_RETRIES) {
                    productDao.updateDownloadState(product.productId, DownloadState.FAILED.name, product.localPath)
                    syncQueueDao.dequeue(item.queueId)
                    errors.add(SyncError(product.driveFileId, error, retryable = false))
                } else {
                    syncQueueDao.markFailed(item.queueId, System.currentTimeMillis(), error)
                    errors.add(SyncError(product.driveFileId, error, retryable = true))
                }
            }
        }
        return errors
    }

    private fun buildProductEntity(
        file: DriveFile,
        pathByDriveId: Map<String, String>,
        existing: ProductEntity? = null,
    ): ProductEntity {
        val parentId = file.parents?.firstOrNull().orEmpty()
        val parentPath = pathByDriveId[parentId].orEmpty()
        val fullPath = if (parentPath.isBlank()) file.name else "$parentPath/${file.name}"
        val segments = fullPath.split('/').filter { it.isNotBlank() }
        val folders = segments.dropLast(1)
        val remoteModified = file.parseModifiedTimeMillis()
        val localFileExists = existing?.localPath?.let { java.io.File(it).exists() } == true
        val isCached = existing != null &&
            existing.modifiedTime >= remoteModified &&
            localFileExists

        return ProductEntity(
            productId = ProductIdGenerator.generate(folders, file.name),
            driveFileId = file.id,
            name = file.name,
            parentFolderDriveId = parentId,
            fullPath = fullPath,
            mimeType = file.mimeType,
            modifiedTime = remoteModified,
            localPath = if (isCached) existing.localPath else existing?.localPath,
            thumbnailPath = existing?.thumbnailPath,
            downloadState = when {
                isCached -> DownloadState.CACHED.name
                else -> DownloadState.PENDING.name
            },
            productType = ProductType.fromPath(fullPath).name,
            syncedAt = System.currentTimeMillis(),
        )
    }

    private suspend fun resolvePath(file: DriveFile, rootId: String): String {
        val parentId = file.parents?.firstOrNull() ?: rootId
        if (parentId == rootId) return file.name
        val parentPath = catalogNodeDao.getByDriveId(parentId)?.path ?: return file.name
        return "$parentPath/${file.name}"
    }

    private suspend fun refreshFolderCounts() {
        val nodes = catalogNodeDao.getAllNodes()
        if (nodes.isEmpty()) return

        val childCounts = nodes
            .mapNotNull { it.parentDriveId }
            .groupingBy { it }
            .eachCount()
        val productCounts = productDao.countByParentFolder()
            .associate { it.parentFolderDriveId to it.count }
        val now = System.currentTimeMillis()

        catalogNodeDao.upsertAll(
            nodes.map { node ->
                node.copy(
                    childCount = childCounts[node.driveId] ?: 0,
                    productCount = productCounts[node.driveId] ?: 0,
                    syncedAt = now,
                )
            },
        )
    }

    companion object {
        const val OP_DOWNLOAD = "DOWNLOAD"
        const val MAX_RETRIES = 5
    }
}

/** Builds folder nodes + path map from flat Drive file list. */
object FolderTreeBuilder {
    data class Tree(
        val nodes: List<CatalogNodeEntity>,
        val imageFiles: List<DriveFile>,
        val pathByDriveId: Map<String, String>,
    )

    fun build(rootId: String, files: List<DriveFile>): Tree {
        val folders = files.filter { it.isFolder }
        val images = files.filter { it.isImage }
        val byId = folders.associateBy { it.id }
        val pathCache = mutableMapOf<String, String>()

        fun resolvePath(driveId: String): String {
            pathCache[driveId]?.let { return it }
            val folder = byId[driveId] ?: return driveId
            val parent = folder.parents?.firstOrNull()
            val path = if (parent == null || parent == rootId || parent !in byId) {
                folder.name
            } else {
                "${resolvePath(parent)}/${folder.name}"
            }
            pathCache[driveId] = path
            return path
        }

        folders.forEach { resolvePath(it.id) }

        val childCounts = folders.groupingBy { it.parents?.firstOrNull() }.eachCount()
        val productCounts = images.groupingBy { it.parents?.firstOrNull() }.eachCount()

        val nodes = folders.map { folder ->
            val path = pathCache[folder.id] ?: folder.name
            CatalogNodeEntity(
                driveId = folder.id,
                name = folder.name,
                parentDriveId = folder.parents?.firstOrNull(),
                depth = path.count { it == '/' },
                path = path,
                modifiedTime = folder.parseModifiedTimeMillis(),
                childCount = childCounts[folder.id] ?: 0,
                productCount = productCounts[folder.id] ?: 0,
                syncedAt = System.currentTimeMillis(),
            )
        }

        val imagePaths = images.associate { file ->
            val parentPath = pathCache[file.parents?.firstOrNull().orEmpty()] ?: ""
            file.id to if (parentPath.isBlank()) file.name else "$parentPath/${file.name}"
        }

        return Tree(
            nodes = nodes,
            imageFiles = images,
            pathByDriveId = pathCache + mapOf(rootId to ""),
        ).let { tree ->
            tree.copy(pathByDriveId = tree.pathByDriveId + imagePaths.mapValues { it.value.substringBeforeLast('/') })
        }
    }
}
