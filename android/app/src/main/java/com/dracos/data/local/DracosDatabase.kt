package com.dracos.data.local

import androidx.room.Database
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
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
    version = 3,
    exportSchema = true,
)
abstract class DracosDatabase : RoomDatabase() {
    abstract fun catalogNodeDao(): CatalogNodeDao
    abstract fun productDao(): ProductDao
    abstract fun syncStateDao(): SyncStateDao
    abstract fun syncQueueDao(): SyncQueueDao

    companion object {
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE catalog_nodes ADD COLUMN modelLocalPath TEXT")
                db.execSQL("ALTER TABLE products ADD COLUMN modelAsset TEXT NOT NULL DEFAULT 'models/generic.glb'")
                db.execSQL("ALTER TABLE products ADD COLUMN modelLocalPath TEXT")
            }
        }

        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE products ADD COLUMN isFavorite INTEGER NOT NULL DEFAULT 0")
            }
        }
    }
}
