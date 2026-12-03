package com.dracos.data.local.mapper

import com.dracos.data.local.entity.CatalogNodeEntity
import com.dracos.data.local.entity.ProductEntity
import com.dracos.domain.model.CatalogNode
import com.dracos.domain.model.DownloadState
import com.dracos.domain.model.ProductItem
import com.dracos.domain.model.ProductType

fun CatalogNodeEntity.toDomain(): CatalogNode = CatalogNode(
    id = driveId,
    driveId = driveId,
    name = name,
    parentId = parentDriveId,
    depth = depth,
    path = path,
    modifiedTime = modifiedTime,
    childCount = childCount,
    productCount = productCount,
)

fun ProductEntity.toDomain(): ProductItem = ProductItem(
    id = productId,
    driveFileId = driveFileId,
    name = name,
    parentFolderId = parentFolderDriveId,
    fullPath = fullPath,
    mimeType = mimeType,
    modifiedTime = modifiedTime,
    localPath = localPath,
    thumbnailPath = thumbnailPath,
    downloadState = DownloadState.valueOf(downloadState),
    productType = ProductType.valueOf(productType),
    modelAsset = modelAsset,
    modelLocalPath = modelLocalPath,
    isFavorite = isFavorite,
)

fun ProductItem.toEntity(syncedAt: Long = System.currentTimeMillis()): ProductEntity = ProductEntity(
    productId = id,
    driveFileId = driveFileId,
    name = name,
    parentFolderDriveId = parentFolderId,
    fullPath = fullPath,
    mimeType = mimeType,
    modifiedTime = modifiedTime,
    localPath = localPath,
    thumbnailPath = thumbnailPath,
    downloadState = downloadState.name,
    productType = productType.name,
    modelAsset = modelAsset,
    modelLocalPath = modelLocalPath,
    isFavorite = isFavorite,
    syncedAt = syncedAt,
)

fun CatalogNode.toEntity(syncedAt: Long = System.currentTimeMillis()): CatalogNodeEntity = CatalogNodeEntity(
    driveId = driveId,
    name = name,
    parentDriveId = parentId,
    depth = depth,
    path = path,
    modifiedTime = modifiedTime,
    childCount = childCount,
    productCount = productCount,
    syncedAt = syncedAt,
)
