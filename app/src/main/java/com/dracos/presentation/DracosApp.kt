package com.dracos.presentation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dracos.presentation.auth.AuthViewModel
import com.dracos.presentation.auth.SignInScreen
import com.dracos.presentation.navigation.DracosNavHost

@Composable
fun DracosApp(
    authViewModel: AuthViewModel = hiltViewModel(),
) {
    val authState by authViewModel.uiState.collectAsStateWithLifecycle()

    if (authState.isSignedIn) {
        DracosNavHost()
    } else {
        SignInScreen(viewModel = authViewModel)
    }
}
