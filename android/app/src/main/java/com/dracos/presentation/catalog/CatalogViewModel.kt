package com.dracos.presentation.catalog

import android.content.Intent
import android.content.IntentSender
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dracos.data.remote.drive.DriveApiErrors
import com.dracos.data.sync.computeRetryDelayMs
import com.dracos.domain.model.CatalogNode
import com.dracos.domain.model.ProductItem
import com.dracos.domain.model.SyncState
import com.dracos.domain.repository.AuthRepository
import com.dracos.domain.repository.AuthSignInRequest
import com.dracos.domain.repository.CatalogRepository
import com.dracos.domain.repository.DriveConfigRepository
import com.dracos.domain.repository.SyncRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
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
    val searchQuery: String = "",
    val showFavoritesOnly: Boolean = false,
    val driveRootFolderId: String = "",
    val favoriteCount: Int = 0,
)

@HiltViewModel
class CatalogViewModel @Inject constructor(
    private val catalogRepository: CatalogRepository,
    private val syncRepository: SyncRepository,
    private val authRepository: AuthRepository,
    private val driveConfigRepository: DriveConfigRepository,
    savedStateHandle: SavedStateHandle,
) : ViewModel() {

    /** Null at root; set automatically from [CatalogRoute.Folder.driveId] via Navigation SavedStateHandle. */
    private val folderDriveId: String? = savedStateHandle["driveId"]

    private val _syncState = MutableStateFlow<SyncState>(SyncState.Idle)
    private val _isLoading = MutableStateFlow(false)
    private val _isSignedIn = MutableStateFlow(false)
    private val _searchQuery = MutableStateFlow("")
    private val _showFavoritesOnly = MutableStateFlow(false)
    private var retryAttempt = 0

    private val _signInIntentSender = MutableSharedFlow<IntentSender>(extraBufferCapacity = 1)
    val signInIntentSender: SharedFlow<IntentSender> = _signInIntentSender.asSharedFlow()

    @OptIn(ExperimentalCoroutinesApi::class)
    private val folderProductsFlow = if (folderDriveId != null) {
        catalogRepository.observeProductsInFolder(folderDriveId)
    } else {
        driveConfigRepository.observeRootFolderId().flatMapLatest { rootId ->
            catalogRepository.observeProductsInFolder(rootId)
        }
    }

    private val nodesFlow = if (folderDriveId == null) {
        catalogRepository.observeRootNodes()
    } else {
        catalogRepository.observeChildNodes(folderDriveId)
    }

    val uiState: StateFlow<CatalogUiState> = combine(
        combine(
            nodesFlow,
            folderProductsFlow,
            catalogRepository.observeAllProducts(),
        ) { nodes, folderProducts, allProducts ->
            Triple(nodes, folderProducts, allProducts)
        },
        combine(
            _syncState,
            syncRepository.observeLastSyncTime(),
            _isLoading,
            _isSignedIn,
        ) { sync, lastSync, loading, signedIn ->
            StatusSnapshot(sync, lastSync, loading, signedIn)
        },
        combine(
            _searchQuery,
            _showFavoritesOnly,
            driveConfigRepository.observeRootFolderId(),
        ) { query, favoritesOnly, rootId ->
            Triple(query, favoritesOnly, rootId)
        },
    ) { dataPart, statusPart, filterPart ->
        val (nodes, folderProducts, allProducts) = dataPart
        val (query, favoritesOnly, rootId) = filterPart
        val trimmedQuery = query.trim()

        val baseProducts = when {
            favoritesOnly && folderDriveId == null -> allProducts.filter { it.isFavorite }
            favoritesOnly -> folderProducts.filter { it.isFavorite }
            trimmedQuery.isNotEmpty() && folderDriveId == null -> allProducts
            else -> folderProducts
        }

        val filteredProducts = if (trimmedQuery.isEmpty()) {
            baseProducts
        } else {
            baseProducts.filter { product ->
                product.name.contains(trimmedQuery, ignoreCase = true) ||
                    product.id.contains(trimmedQuery, ignoreCase = true) ||
                    product.fullPath.contains(trimmedQuery, ignoreCase = true)
            }
        }

        val filteredNodes = when {
            favoritesOnly -> emptyList()
            trimmedQuery.isEmpty() -> nodes
            else -> nodes.filter { it.name.contains(trimmedQuery, ignoreCase = true) }
        }

        val favoriteCount = if (folderDriveId == null) {
            allProducts.count { it.isFavorite }
        } else {
            folderProducts.count { it.isFavorite }
        }

        CatalogUiState(
            subsections = filteredNodes,
            products = filteredProducts,
            syncState = statusPart.syncState,
            lastSyncTime = statusPart.lastSyncTime,
            isLoading = statusPart.isLoading,
            isSignedIn = statusPart.isSignedIn,
            searchQuery = query,
            showFavoritesOnly = favoritesOnly,
            driveRootFolderId = rootId,
            favoriteCount = favoriteCount,
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), CatalogUiState())

    init {
        viewModelScope.launch {
            _isSignedIn.value = authRepository.isSignedIn()
            if (_isSignedIn.value && folderDriveId == null) {
                runSync()
            }
        }
    }

    fun setSearchQuery(query: String) {
        _searchQuery.value = query
    }

    fun toggleFavoritesFilter() {
        _showFavoritesOnly.value = !_showFavoritesOnly.value
    }

    fun toggleProductFavorite(product: ProductItem) {
        viewModelScope.launch {
            catalogRepository.setFavorite(product.id, !product.isFavorite)
        }
    }

    fun updateDriveRootFolder(rawInput: String) {
        viewModelScope.launch {
            driveConfigRepository.setRootFolderId(rawInput)
                .onSuccess { newId ->
                    _syncState.value = SyncState.Info("Drive folder updated ($newId).")
                    if (_isSignedIn.value) {
                        runSync(forceFullSync = true)
                    }
                }
                .onFailure { error ->
                    _syncState.value = SyncState.Error(
                        message = error.message ?: "Invalid Drive folder ID",
                        retryable = false,
                    )
                }
        }
    }

    fun resetDriveRootFolder() {
        viewModelScope.launch {
            driveConfigRepository.resetRootFolderId()
            _syncState.value = SyncState.Info("Reset to default Drive folder.")
            if (_isSignedIn.value) {
                runSync(forceFullSync = true)
            }
        }
    }

    fun startSignIn() {
        viewModelScope.launch { beginSignIn() }
    }

    fun signOut() {
        viewModelScope.launch {
            authRepository.signOut()
            _isSignedIn.value = false
            _syncState.value = SyncState.Info("Signed out. Cached designs remain available offline.")
        }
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

    private data class StatusSnapshot(
        val syncState: SyncState,
        val lastSyncTime: Long?,
        val isLoading: Boolean,
        val isSignedIn: Boolean,
    )

    companion object {
        private const val MAX_UI_RETRIES = 3
    }
}
