package com.dracos.data.repository

import com.dracos.BuildConfig
import com.dracos.data.local.dao.CatalogNodeDao
import com.dracos.data.local.dao.ProductDao
import com.dracos.data.local.mapper.toDomain
import com.dracos.domain.util.DriveFolderId
import com.dracos.domain.model.CatalogNode
import com.dracos.domain.model.ProductItem
import com.dracos.domain.repository.CatalogRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class CatalogRepositoryImpl @Inject constructor(
    private val catalogNodeDao: CatalogNodeDao,
    private val productDao: ProductDao,
) : CatalogRepository {

    override fun observeRootNodes(): Flow<List<CatalogNode>> =
        catalogNodeDao.observeChildNodes(DriveFolderId.normalize(BuildConfig.DRIVE_ROOT_FOLDER_ID))
            .map { list -> list.map { it.toDomain() } }

    override fun observeChildNodes(parentId: String): Flow<List<CatalogNode>> =
        catalogNodeDao.observeChildNodes(parentId).map { list -> list.map { it.toDomain() } }

    override fun observeProductsInFolder(folderDriveId: String): Flow<List<ProductItem>> =
        productDao.observeByFolder(folderDriveId).map { list -> list.map { it.toDomain() } }

    override fun observeProductById(productId: String): Flow<ProductItem?> =
        productDao.observeById(productId).map { entity -> entity?.toDomain() }

    override suspend fun getProductById(productId: String): ProductItem? =
        productDao.getById(productId)?.toDomain()

    override suspend fun getNodeByDriveId(driveId: String): CatalogNode? =
        catalogNodeDao.getByDriveId(driveId)?.toDomain()
}
