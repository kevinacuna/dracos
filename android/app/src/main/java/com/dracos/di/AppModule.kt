package com.dracos.di

import android.content.Context
import androidx.room.Room
import androidx.work.WorkManager
import com.dracos.BuildConfig
import com.dracos.data.auth.AuthRepositoryImpl
import com.dracos.data.local.DracosDatabase
import com.dracos.data.remote.drive.GoogleDriveApi
import com.dracos.data.repository.CatalogRepositoryImpl
import com.dracos.data.repository.DriveConfigRepositoryImpl
import com.dracos.data.repository.SyncRepositoryImpl
import com.dracos.domain.repository.AuthRepository
import com.dracos.domain.repository.CatalogRepository
import com.dracos.domain.repository.DriveConfigRepository
import com.dracos.domain.repository.SyncRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object AppModule {

    @Provides
    @Singleton
    fun provideDatabase(@ApplicationContext context: Context): DracosDatabase =
        Room.databaseBuilder(context, DracosDatabase::class.java, "dracos.db")
            .addMigrations(DracosDatabase.MIGRATION_1_2, DracosDatabase.MIGRATION_2_3)
            .build()

    @Provides
    fun provideCatalogNodeDao(db: DracosDatabase) = db.catalogNodeDao()

    @Provides
    fun provideProductDao(db: DracosDatabase) = db.productDao()

    @Provides
    fun provideSyncStateDao(db: DracosDatabase) = db.syncStateDao()

    @Provides
    fun provideSyncQueueDao(db: DracosDatabase) = db.syncQueueDao()

    @Provides
    @Singleton
    fun provideOkHttp(): OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .addInterceptor(
            HttpLoggingInterceptor().apply {
                level = if (BuildConfig.DEBUG) {
                    HttpLoggingInterceptor.Level.BASIC
                } else {
                    HttpLoggingInterceptor.Level.NONE
                }
            },
        )
        .build()

    @Provides
    @Singleton
    fun provideDriveApi(client: OkHttpClient): GoogleDriveApi =
        Retrofit.Builder()
            .baseUrl("https://www.googleapis.com/drive/v3/")
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(GoogleDriveApi::class.java)

    @Provides
    @Singleton
    fun provideWorkManager(@ApplicationContext context: Context): WorkManager =
        WorkManager.getInstance(context)
}

@Module
@InstallIn(SingletonComponent::class)
abstract class RepositoryModule {

    @Binds
    @Singleton
    abstract fun bindCatalogRepository(impl: CatalogRepositoryImpl): CatalogRepository

    @Binds
    @Singleton
    abstract fun bindSyncRepository(impl: SyncRepositoryImpl): SyncRepository

    @Binds
    @Singleton
    abstract fun bindAuthRepository(impl: AuthRepositoryImpl): AuthRepository

    @Binds
    @Singleton
    abstract fun bindDriveConfigRepository(impl: DriveConfigRepositoryImpl): DriveConfigRepository
}
