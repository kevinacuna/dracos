package com.dracos.presentation.catalog

import android.content.Intent
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dracos.BuildConfig
import com.dracos.data.remote.drive.DriveApiErrors
import com.dracos.data.sync.computeRetryDelayMs
import com.dracos.domain.model.CatalogNode
import com.dracos.domain.model.ProductItem
import com.dracos.domain.model.SyncState
import com.dracos.domain.repository.AuthRepository
import com.dracos.domain.repository.CatalogRepository
import com.dracos.domain.repository.SyncRepository
import com.dracos.domain.util.DriveFolderId
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

data class CatalogUiState(
    val subsections: List<CatalogNode> = emptyList(),
    val products: List<ProductItem> = emptyList(),
    val syncState: SyncState = SyncState.Idle,
    val lastSyncTime: Long? = null,
    val isLoading: Boolean = false,
    val isSignedIn: Boolean = false,
)

@HiltViewModel
class CatalogViewModel @Inject constructor(
    private val catalogRepository: CatalogRepository,
    private val syncRepository: SyncRepository,
    private val authRepository: AuthRepository,
    savedStateHandle: SavedStateHandle,
) : ViewModel() {

    /** Null at root; set automatically from [CatalogRoute.Folder.driveId] via Navigation SavedStateHandle. */
    private val folderDriveId: String? = savedStateHandle["driveId"]

    private val _syncState = MutableStateFlow<SyncState>(SyncState.Idle)
    private val _isLoading = MutableStateFlow(false)
    private val _isSignedIn = MutableStateFlow(authRepository.isSignedIn())
    private var retryAttempt = 0

    val uiState: StateFlow<CatalogUiState> = combine(
        if (folderDriveId == null) {
            catalogRepository.observeRootNodes()
        } else {
            catalogRepository.observeChildNodes(folderDriveId)
        },
        catalogRepository.observeProductsInFolder(
            folderDriveId ?: DriveFolderId.normalize(BuildConfig.DRIVE_ROOT_FOLDER_ID),
        ),
        _syncState,
        syncRepository.observeLastSyncTime(),
        _isLoading,
        _isSignedIn,
    ) { nodes, products, sync, lastSync, loading, signedIn ->
        CatalogUiState(
            subsections = nodes,
            products = products,
            syncState = sync,
            lastSyncTime = lastSync,
            isLoading = loading,
            isSignedIn = signedIn,
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), CatalogUiState())

    init {
        if (authRepository.isSignedIn()) {
            refreshSync()
        }
    }

    fun createSignInIntent(): Intent = authRepository.createSignInIntent()

    fun onSignInResult(data: Intent?) {
        viewModelScope.launch {
            _isLoading.value = true
            val result = authRepository.completeSignInFromIntent(data)
            _isLoading.value = false
            _isSignedIn.value = result.isSuccess
            if (result.isSuccess) {
                refreshSync()
            } else {
                _syncState.value = SyncState.Error(
                    message = result.exceptionOrNull()?.message ?: "Sign-in failed",
                    retryable = false,
                )
            }
        }
    }

    fun refreshSync() {
        if (!authRepository.isSignedIn()) {
            _isSignedIn.value = false
            _syncState.value = SyncState.Info(
                "Showing offline cache. Sign in to sync and download designs from Google Drive.",
            )
            return
        }
        _isSignedIn.value = true
        viewModelScope.launch {
            _isLoading.value = true
            _syncState.value = SyncState.Syncing
            val result = syncRepository.syncIncremental()
            _isLoading.value = false
            _syncState.value = result.fold(
                onSuccess = { SyncState.Success(it) },
                onFailure = { error ->
                    SyncState.Error(
                        message = error.message ?: "Sync failed",
                        retryable = DriveApiErrors.isRetryable(error),
                    )
                },
            )
            if (result.isFailure && retryAttempt < MAX_UI_RETRIES) {
                val error = result.exceptionOrNull()
                if (error != null && DriveApiErrors.isRetryable(error)) {
                    delay(computeRetryDelayMs(retryAttempt))
                    retryAttempt++
                    refreshSync()
                }
            } else if (result.isSuccess) {
                retryAttempt = 0
            }
        }
    }

    companion object {
        private const val MAX_UI_RETRIES = 3
    }
}
