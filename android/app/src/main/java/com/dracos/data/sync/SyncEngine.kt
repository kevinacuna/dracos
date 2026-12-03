package com.dracos.data.sync

import com.dracos.data.local.DesignFileStorage
import com.dracos.data.local.ModelFileStorage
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
import com.dracos.di.IoDispatcher
import com.dracos.domain.model.DownloadState
import com.dracos.domain.model.ProductType
import com.dracos.domain.model.SyncError
import com.dracos.domain.model.SyncResult
import com.dracos.domain.repository.AuthRepository
import com.dracos.domain.repository.DriveConfigRepository
import com.dracos.domain.util.ProductIdGenerator
import com.dracos.domain.util.ProductModelResolver
import kotlinx.coroutines.CoroutineDispatcher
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
    private val driveConfigRepository: DriveConfigRepository,
    private val catalogNodeDao: CatalogNodeDao,
    private val productDao: ProductDao,
    private val syncStateDao: SyncStateDao,
    private val syncQueueDao: SyncQueueDao,
    private val fileStorage: DesignFileStorage,
    private val modelFileStorage: ModelFileStorage,
    private val productModelResolver: ProductModelResolver,
    @IoDispatcher private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun syncIncremental(forceFullSync: Boolean = false): Result<SyncResult> = withContext(ioDispatcher) {
        val tokenResult = authRepository.getAccessToken()
        if (tokenResult.isFailure) {
            return@withContext Result.failure(
                tokenResult.exceptionOrNull() ?: IllegalStateException("Not authenticated"),
            )
        }
        val accessToken = tokenResult.getOrThrow()
        val rootId = driveConfigRepository.getRootFolderId()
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
            if (forceFullSync) {
                performFullSync(accessToken, rootId, sharedDriveId)
            } else {
                syncWithRecovery(accessToken, rootId, sharedDriveId, syncState)
            }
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
        val nodesWithModels = syncCategoryModels(
            accessToken = accessToken,
            rootId = rootId,
            nodes = tree.nodes,
            files = snapshot.files,
        )
        val categoryModelPaths = categoryModelPathByName(nodesWithModels)

        val now = System.currentTimeMillis()
        catalogNodeDao.upsertAll(nodesWithModels.map { it.copy(syncedAt = now) })

        val products = tree.imageFiles.map { file ->
            val existing = productDao.getByDriveFileId(file.id)
            buildProductEntity(file, tree.pathByDriveId, categoryModelPaths, existing)
        }
        upsertProductsReplacingStaleIds(products)

        val activeFileIds = products.map { it.driveFileId }
        val stale = productDao.getAllDriveIdsWithModifiedTime()
            .filter { it.driveFileId !in activeFileIds }
        stale.forEach { row ->
            productDao.getByDriveFileId(row.driveFileId)?.let { product ->
                fileStorage.deleteDesign(product.localPath, product.thumbnailPath)
            }
        }
        productDao.deleteNotIn(activeFileIds.ifEmpty { listOf("__none__") })
        catalogNodeDao.deleteNotIn(nodesWithModels.map { it.driveId }.ifEmpty { listOf("__none__") })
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
        val knownProductFileIds = productDao.getAllDriveIdsWithModifiedTime()
            .map { it.driveFileId }
            .toSet()

        var added = 0
        var updated = 0
        var deleted = 0
        val errors = mutableListOf<SyncError>()

        val batch = driveRemote.fetchChangesSince(
            accessToken,
            syncState.driveChangeToken!!,
            rootId,
            knownFolders,
            knownProductFileIds,
            sharedDriveId,
        ).getOrThrow()

        for (change in batch.changes) {
            if (change.removed) {
                val fileId = change.fileId ?: continue
                val existing = productDao.getByDriveFileId(fileId)
                if (existing != null) {
                    fileStorage.deleteDesign(existing.localPath, existing.thumbnailPath)
                    productDao.deleteByDriveFileId(fileId)
                    deleted++
                    continue
                }
                val folder = catalogNodeDao.getByDriveId(fileId)
                if (folder != null) {
                    deleted += deleteFolderSubtree(folder)
                }
                continue
            }
            val file = change.file ?: continue
            if (file.isCategoryModel) {
                val parentId = file.parents?.firstOrNull() ?: continue
                val node = catalogNodeDao.getByDriveId(parentId) ?: continue
                if (node.parentDriveId != rootId) continue
                val localPath = downloadCategoryModel(accessToken, parentId, file.id)
                catalogNodeDao.upsertAll(listOf(node.copy(modelLocalPath = localPath)))
                updateProductsForCategory(node.name, localPath)
                added++
                continue
            }
            if (!file.isFolder) continue

            val path = resolvePath(file, rootId)
            val existingNode = catalogNodeDao.getByDriveId(file.id)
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
                        modelLocalPath = existingNode?.modelLocalPath,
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
            val productId = ProductIdGenerator.generateFromFullPath(path)
            val existing = productDao.getByDriveFileId(file.id)
            val remoteModified = file.parseModifiedTimeMillis()

            val modelFields = resolveModelFields(path, categoryModelPathByName(catalogNodeDao.getAllNodes()))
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
                modelAsset = modelFields.first,
                modelLocalPath = modelFields.second,
                isFavorite = existing?.isFavorite ?: false,
                syncedAt = System.currentTimeMillis(),
            )
            upsertProductsReplacingStaleIds(listOf(entity))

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
        val attemptedInPass = mutableSetOf<String>()
        while (true) {
            val pendingBatch = syncQueueDao.peek(batchSize)
            val unattempted = pendingBatch.filter { it.driveFileId !in attemptedInPass }
            if (unattempted.isEmpty()) break
            attemptedInPass.addAll(unattempted.map { it.driveFileId })
            val batchErrors = processDownloadQueue(accessToken, batchSize)
            allErrors.addAll(batchErrors)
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
                val bytes = downloadResult.getOrThrow()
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
                        modelAsset = product.modelAsset,
                        modelLocalPath = product.modelLocalPath,
                        isFavorite = product.isFavorite,
                    ),
                    bytes,
                )
                fileStorage.generateAndSaveThumbnail(product.productId, bytes)?.let { thumbFile ->
                    productDao.updateThumbnail(product.productId, thumbFile.absolutePath)
                }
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

    private suspend fun syncCategoryModels(
        accessToken: String,
        rootId: String,
        nodes: List<CatalogNodeEntity>,
        files: List<DriveFile>,
    ): List<CatalogNodeEntity> {
        val categoryIds = nodes.filter { it.parentDriveId == rootId }.map { it.driveId }.toSet()
        val modelFilesByCategory = files
            .filter { it.isCategoryModel && it.parents?.firstOrNull() in categoryIds }
            .associateBy { it.parents!!.first() }

        return nodes.map { node ->
            if (node.parentDriveId != rootId) return@map node
            val modelFile = modelFilesByCategory[node.driveId]
            if (modelFile == null) {
                modelFileStorage.deleteCategoryModel(node.driveId)
                node.copy(modelLocalPath = null)
            } else {
                val localPath = downloadCategoryModel(accessToken, node.driveId, modelFile.id)
                node.copy(modelLocalPath = localPath)
            }
        }
    }

    private suspend fun downloadCategoryModel(
        accessToken: String,
        categoryDriveId: String,
        driveFileId: String,
    ): String? {
        val download = driveRemote.downloadFile(accessToken, driveFileId)
        if (download.isFailure) {
            return modelFileStorage.getCategoryModelPath(categoryDriveId)
        }
        return modelFileStorage
            .saveCategoryModel(categoryDriveId, download.getOrThrow())
            .absolutePath
    }

    private fun categoryModelPathByName(nodes: List<CatalogNodeEntity>): Map<String, String?> =
        nodes
            .filter { it.parentDriveId != null && it.depth == 0 }
            .associate { it.name.uppercase() to it.modelLocalPath }

    private fun resolveModelFields(
        fullPath: String,
        categoryModelPaths: Map<String, String?>,
    ): Pair<String, String?> {
        val categoryName = productModelResolver.categoryName(fullPath)?.uppercase()
        val modelAsset = productModelResolver.resolveAssetFromPath(fullPath)
        val modelLocalPath = categoryName?.let { categoryModelPaths[it] }
        return modelAsset to modelLocalPath
    }

    private suspend fun updateProductsForCategory(categoryName: String, modelLocalPath: String?) {
        val prefix = "$categoryName/"
        val matching = productDao.getAllWithFullPathPrefix(prefix)
        if (matching.isEmpty()) return
        val modelAsset = productModelResolver.resolveAsset(categoryName)
        productDao.upsertAll(
            matching.map { product ->
                product.copy(
                    modelAsset = modelAsset,
                    modelLocalPath = modelLocalPath,
                    syncedAt = System.currentTimeMillis(),
                )
            },
        )
    }

    private fun buildProductEntity(
        file: DriveFile,
        pathByDriveId: Map<String, String>,
        categoryModelPaths: Map<String, String?>,
        existing: ProductEntity? = null,
    ): ProductEntity {
        val parentId = file.parents?.firstOrNull().orEmpty()
        val parentPath = pathByDriveId[parentId].orEmpty()
        val fullPath = if (parentPath.isBlank()) file.name else "$parentPath/${file.name}"
        val remoteModified = file.parseModifiedTimeMillis()
        val localFileExists = existing?.localPath?.let { java.io.File(it).exists() } == true
        val isCached = existing != null &&
            existing.modifiedTime >= remoteModified &&
            localFileExists

        val modelFields = resolveModelFields(fullPath, categoryModelPaths)

        return ProductEntity(
            productId = ProductIdGenerator.generateFromFullPath(fullPath),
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
            modelAsset = modelFields.first,
            modelLocalPath = modelFields.second,
            isFavorite = existing?.isFavorite ?: false,
            syncedAt = System.currentTimeMillis(),
        )
    }

    /**
     * Room upserts on [ProductEntity.productId]. When the ID algorithm changes, the same
     * [ProductEntity.driveFileId] would otherwise leave stale rows with the old primary key.
     */
    private suspend fun upsertProductsReplacingStaleIds(products: List<ProductEntity>) {
        for (product in products) {
            val existing = productDao.getByDriveFileId(product.driveFileId)
            if (existing != null && existing.productId != product.productId) {
                productDao.deleteByDriveFileId(product.driveFileId)
            }
        }
        productDao.upsertAll(products)
    }

    private suspend fun resolvePath(file: DriveFile, rootId: String): String {
        val parentId = file.parents?.firstOrNull() ?: rootId
        if (parentId == rootId) return file.name
        val parentPath = catalogNodeDao.getByDriveId(parentId)?.path ?: return file.name
        return "$parentPath/${file.name}"
    }

    private suspend fun deleteFolderSubtree(folder: CatalogNodeEntity): Int {
        val pathPrefix = "${folder.path}/"
        val nodesToDelete = catalogNodeDao.getAllNodes()
            .filter { it.driveId == folder.driveId || it.path.startsWith(pathPrefix) }
        val folderIds = nodesToDelete.map { it.driveId }.toSet()
        val productsToDelete = productDao.getAllWithFullPathPrefix(pathPrefix)

        productsToDelete.forEach { product ->
            fileStorage.deleteDesign(product.localPath, product.thumbnailPath)
            productDao.deleteByDriveFileId(product.driveFileId)
        }
        val remainingNodeIds = catalogNodeDao.getAllDriveIds().filter { it !in folderIds }
        catalogNodeDao.deleteNotIn(remainingNodeIds.ifEmpty { listOf("__none__") })
        nodesToDelete.forEach { node ->
            modelFileStorage.deleteCategoryModel(node.driveId)
        }
        return productsToDelete.size + nodesToDelete.size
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
                modelLocalPath = null,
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
