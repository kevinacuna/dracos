package com.dracos.data.sync

import android.content.Context
import androidx.hilt.work.HiltWorker
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkerParameters
import com.dracos.domain.repository.AuthRepository
import com.dracos.domain.repository.SyncRepository
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject
import java.util.concurrent.TimeUnit
import kotlin.math.min

/**
 * Background sync with exponential backoff on failure.
 *
 * Retry schedule: 30s → 60s → 120s … capped at 8h (WorkManager max backoff).
 * Requires network; reads/writes local cache regardless of UI state.
 */
@HiltWorker
class SyncWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val syncEngine: SyncEngine,
    private val authRepository: AuthRepository,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        if (!authRepository.isSignedIn()) return Result.failure()

        val syncResult = syncEngine.syncIncremental()
        if (syncResult.isFailure) {
            return if (runAttemptCount < MAX_RUN_ATTEMPTS) {
                Result.retry()
            } else {
                Result.failure()
            }
        }

        val token = authRepository.getAccessToken().getOrNull() ?: return Result.retry()
        val downloadErrors = syncEngine.processDownloadQueue(token, maxItems = 20)
        val retryableErrors = downloadErrors.count { it.retryable }

        return when {
            retryableErrors > 0 && runAttemptCount < MAX_RUN_ATTEMPTS -> Result.retry()
            else -> Result.success()
        }
    }

    companion object {
        const val WORK_NAME = "dracos_sync"

        private const val MAX_RUN_ATTEMPTS = 8

        fun periodicRequest() = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
            .setConstraints(
                Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build(),
            )
            .setBackoffCriteria(
                BackoffPolicy.EXPONENTIAL,
                min(30L * (1 shl 0), 3600L),
                TimeUnit.SECONDS,
            )
            .build()

        fun oneTimeRequest() = androidx.work.OneTimeWorkRequestBuilder<SyncWorker>()
            .setConstraints(
                Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build(),
            )
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
    }
}

/** Computes backoff delay for manual retry UI. */
fun computeRetryDelayMs(attempt: Int): Long {
    val baseMs = 1_000L
    val maxMs = 60_000L
    return min(baseMs * (1L shl attempt.coerceAtMost(6)), maxMs)
}
