package com.dracos.data.repository

import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.WorkManager
import com.dracos.data.local.dao.SyncStateDao
import com.dracos.data.sync.SyncEngine
import com.dracos.data.sync.SyncWorker
import com.dracos.domain.model.SyncResult
import com.dracos.domain.repository.AuthRepository
import com.dracos.domain.repository.SyncRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class SyncRepositoryImpl @Inject constructor(
    private val syncEngine: SyncEngine,
    private val syncStateDao: SyncStateDao,
    private val authRepository: AuthRepository,
    private val workManager: WorkManager,
) : SyncRepository {

    override fun observeLastSyncTime(): Flow<Long?> =
        syncStateDao.observe().map { it?.lastIncrementalSyncTime }

    override suspend fun syncIncremental(): Result<SyncResult> =
        syncWithDownloads(forceFullSync = false)

    override suspend fun syncFull(): Result<SyncResult> =
        syncWithDownloads(forceFullSync = true)

    private suspend fun syncWithDownloads(forceFullSync: Boolean): Result<SyncResult> {
        val syncResult = syncEngine.syncIncremental(forceFullSync = forceFullSync)
        if (syncResult.isSuccess) {
            val token = authRepository.getAccessToken().getOrNull()
            if (token != null) {
                val downloadErrors = syncEngine.processAllDownloads(token)
                if (downloadErrors.isNotEmpty()) {
                    val result = syncResult.getOrThrow()
                    return Result.success(
                        result.copy(errors = result.errors + downloadErrors),
                    )
                }
            }
        }
        return syncResult
    }

    override suspend fun scheduleBackgroundSync() {
        workManager.enqueueUniquePeriodicWork(
            SyncWorker.WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            SyncWorker.periodicRequest(),
        )
    }

    override suspend fun cancelBackgroundSync() {
        workManager.cancelUniqueWork(SyncWorker.WORK_NAME)
    }
}
