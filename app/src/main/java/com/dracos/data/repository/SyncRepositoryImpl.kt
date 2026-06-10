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

    override suspend fun syncIncremental(): Result<SyncResult> {
        val syncResult = syncEngine.syncIncremental()
        if (syncResult.isSuccess) {
            val token = authRepository.getAccessToken().getOrNull()
            if (token != null) {
                syncEngine.processDownloadQueue(token)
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
