package com.dracos.data.repository

import com.dracos.data.local.dao.CatalogNodeDao
import com.dracos.data.local.dao.ProductDao
import com.dracos.data.local.mapper.toDomain
import com.dracos.domain.model.CatalogNode
import com.dracos.domain.model.ProductItem
import com.dracos.domain.repository.CatalogRepository
import com.dracos.domain.repository.DriveConfigRepository
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class CatalogRepositoryImpl @Inject constructor(
    private val catalogNodeDao: CatalogNodeDao,
    private val productDao: ProductDao,
    private val driveConfigRepository: DriveConfigRepository,
) : CatalogRepository {

    @OptIn(ExperimentalCoroutinesApi::class)
    override fun observeRootNodes(): Flow<List<CatalogNode>> =
        driveConfigRepository.observeRootFolderId().flatMapLatest { rootId ->
            catalogNodeDao.observeChildNodes(rootId)
                .map { list -> list.map { it.toDomain() } }
        }

    override fun observeChildNodes(parentId: String): Flow<List<CatalogNode>> =
        catalogNodeDao.observeChildNodes(parentId).map { list -> list.map { it.toDomain() } }

    override fun observeProductsInFolder(folderDriveId: String): Flow<List<ProductItem>> =
        productDao.observeByFolder(folderDriveId).map { list -> list.map { it.toDomain() } }

    override fun observeAllProducts(): Flow<List<ProductItem>> =
        productDao.observeAll().map { list -> list.map { it.toDomain() } }

    override fun observeFavoriteProducts(): Flow<List<ProductItem>> =
        productDao.observeFavorites().map { list -> list.map { it.toDomain() } }

    override fun observeProductById(productId: String): Flow<ProductItem?> =
        productDao.observeById(productId).map { entity -> entity?.toDomain() }

    override suspend fun setFavorite(productId: String, isFavorite: Boolean) {
        productDao.setFavorite(productId, isFavorite)
    }

    override suspend fun getProductById(productId: String): ProductItem? =
        productDao.getById(productId)?.toDomain()

    override suspend fun getNodeByDriveId(driveId: String): CatalogNode? =
        catalogNodeDao.getByDriveId(driveId)?.toDomain()
}
