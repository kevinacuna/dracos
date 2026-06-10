package com.dracos.data.local

import androidx.room.Database
import androidx.room.RoomDatabase
import com.dracos.data.local.dao.CatalogNodeDao
import com.dracos.data.local.dao.ProductDao
import com.dracos.data.local.dao.SyncQueueDao
import com.dracos.data.local.dao.SyncStateDao
import com.dracos.data.local.entity.CatalogNodeEntity
import com.dracos.data.local.entity.ProductEntity
import com.dracos.data.local.entity.SyncQueueEntity
import com.dracos.data.local.entity.SyncStateEntity

@Database(
    entities = [
        CatalogNodeEntity::class,
        ProductEntity::class,
        SyncStateEntity::class,
        SyncQueueEntity::class,
    ],
    version = 2,
    exportSchema = true,
)
abstract class DracosDatabase : RoomDatabase() {
    abstract fun catalogNodeDao(): CatalogNodeDao
    abstract fun productDao(): ProductDao
    abstract fun syncStateDao(): SyncStateDao
    abstract fun syncQueueDao(): SyncQueueDao
}
