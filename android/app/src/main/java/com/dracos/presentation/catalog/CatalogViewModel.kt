package com.dracos.presentation.catalog

import android.content.Intent
import android.content.IntentSender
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
import com.dracos.domain.repository.AuthSignInRequest
import com.dracos.domain.repository.CatalogRepository
import com.dracos.domain.repository.SyncRepository
import com.dracos.domain.util.DriveFolderId
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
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
    private val _isSignedIn = MutableStateFlow(false)
    private var retryAttempt = 0

    private val _signInIntentSender = MutableSharedFlow<IntentSender>(extraBufferCapacity = 1)
    val signInIntentSender: SharedFlow<IntentSender> = _signInIntentSender.asSharedFlow()

    val uiState: StateFlow<CatalogUiState> = combine(
        combine(
            if (folderDriveId == null) {
                catalogRepository.observeRootNodes()
            } else {
                catalogRepository.observeChildNodes(folderDriveId)
            },
            catalogRepository.observeProductsInFolder(
                folderDriveId ?: DriveFolderId.normalize(BuildConfig.DRIVE_ROOT_FOLDER_ID),
            ),
            _syncState,
        ) { nodes, products, sync ->
            Triple(nodes, products, sync)
        },
        combine(
            syncRepository.observeLastSyncTime(),
            _isLoading,
            _isSignedIn,
        ) { lastSync, loading, signedIn ->
            Triple(lastSync, loading, signedIn)
        },
    ) { catalogPart, statusPart ->
        CatalogUiState(
            subsections = catalogPart.first,
            products = catalogPart.second,
            syncState = catalogPart.third,
            lastSyncTime = statusPart.first,
            isLoading = statusPart.second,
            isSignedIn = statusPart.third,
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), CatalogUiState())

    init {
        viewModelScope.launch {
            _isSignedIn.value = authRepository.isSignedIn()
            if (_isSignedIn.value) {
                runSync()
            }
        }
    }

    fun startSignIn() {
        viewModelScope.launch { beginSignIn() }
    }

    fun onSignInResult(data: Intent?) {
        viewModelScope.launch {
            _isLoading.value = true
            val result = authRepository.completeSignInFromIntent(data)
            _isLoading.value = false
            _isSignedIn.value = result.isSuccess
            if (result.isSuccess) {
                runSync()
            } else {
                _syncState.value = SyncState.Error(
                    message = result.exceptionOrNull()?.message ?: "Sign-in failed",
                    retryable = false,
                )
            }
        }
    }

    fun refreshSync() {
        viewModelScope.launch {
            val signedIn = authRepository.isSignedIn()
            _isSignedIn.value = signedIn
            if (!signedIn) {
                _syncState.value = SyncState.Info("Sign in with Google to sync from Drive.")
                beginSignIn()
                return@launch
            }
            runSync(forceFullSync = true)
        }
    }

    private suspend fun beginSignIn() {
        _isLoading.value = true
        authRepository.requestSignIn()
            .onSuccess { request ->
                when (request) {
                    is AuthSignInRequest.ConsentRequired -> {
                        _isLoading.value = false
                        _signInIntentSender.emit(request.intentSender)
                    }
                    AuthSignInRequest.Completed -> {
                        _isLoading.value = false
                        _isSignedIn.value = true
                        runSync()
                    }
                }
            }
            .onFailure { error ->
                _isLoading.value = false
                _syncState.value = SyncState.Error(
                    message = error.message ?: "Sign-in failed",
                    retryable = false,
                )
            }
    }

    private suspend fun runSync(forceFullSync: Boolean = false) {
        _isSignedIn.value = true
        _isLoading.value = true
        _syncState.value = SyncState.Syncing
        val result = if (forceFullSync) {
            syncRepository.syncFull()
        } else {
            syncRepository.syncIncremental()
        }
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
                runSync(forceFullSync = forceFullSync)
            }
        } else if (result.isSuccess) {
            retryAttempt = 0
        }
    }

    companion object {
        private const val MAX_UI_RETRIES = 3
    }
}
