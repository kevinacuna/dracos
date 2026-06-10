package com.dracos.presentation.auth

import android.content.Intent
import android.content.IntentSender
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dracos.domain.repository.AuthRepository
import com.dracos.domain.repository.AuthSignInRequest
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class AuthUiState(
    val isSignedIn: Boolean = false,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
)

@HiltViewModel
class AuthViewModel @Inject constructor(
    private val authRepository: AuthRepository,
) : ViewModel() {

    private val _uiState = MutableStateFlow(AuthUiState())
    val uiState: StateFlow<AuthUiState> = _uiState.asStateFlow()

    private val _signInIntentSender = MutableSharedFlow<IntentSender>(extraBufferCapacity = 1)
    val signInIntentSender: SharedFlow<IntentSender> = _signInIntentSender.asSharedFlow()

    init {
        viewModelScope.launch {
            _uiState.update { it.copy(isSignedIn = authRepository.isSignedIn()) }
        }
    }

    fun startSignIn() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            authRepository.requestSignIn()
                .onSuccess { request ->
                    when (request) {
                        is AuthSignInRequest.ConsentRequired -> {
                            _uiState.update { it.copy(isLoading = false) }
                            _signInIntentSender.emit(request.intentSender)
                        }
                        AuthSignInRequest.Completed -> {
                            _uiState.update {
                                it.copy(isLoading = false, isSignedIn = true, errorMessage = null)
                            }
                        }
                    }
                }
                .onFailure { error ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = error.message,
                        )
                    }
                }
        }
    }

    fun onSignInResult(data: Intent?) {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val result = authRepository.completeSignInFromIntent(data)
            _uiState.update {
                it.copy(
                    isLoading = false,
                    isSignedIn = result.isSuccess,
                    errorMessage = result.exceptionOrNull()?.message,
                )
            }
        }
    }

    fun clearError() {
        _uiState.update { it.copy(errorMessage = null) }
    }
}
