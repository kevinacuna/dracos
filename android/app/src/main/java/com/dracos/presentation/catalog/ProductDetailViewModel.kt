package com.dracos.presentation.catalog

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dracos.domain.model.ProductItem
import com.dracos.domain.repository.CatalogRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

data class ProductDetailUiState(
    val product: ProductItem? = null,
    val isLoading: Boolean = true,
    val error: String? = null,
)

@HiltViewModel
class ProductDetailViewModel @Inject constructor(
    private val catalogRepository: CatalogRepository,
    savedStateHandle: SavedStateHandle,
) : ViewModel() {

    private val productIdFlow = MutableStateFlow<String?>(savedStateHandle["productId"])

    @OptIn(ExperimentalCoroutinesApi::class)
    val uiState: StateFlow<ProductDetailUiState> = productIdFlow
        .filterNotNull()
        .flatMapLatest { id ->
            catalogRepository.observeProductById(id).map { product ->
                if (product != null) {
                    ProductDetailUiState(product = product, isLoading = false)
                } else {
                    ProductDetailUiState(isLoading = false, error = "Product not found")
                }
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), ProductDetailUiState())

    fun load(productId: String) {
        if (productIdFlow.value != productId) {
            productIdFlow.value = productId
        }
    }

    fun toggleFavorite() {
        val product = uiState.value.product ?: return
        viewModelScope.launch {
            catalogRepository.setFavorite(product.id, !product.isFavorite)
        }
    }
}
