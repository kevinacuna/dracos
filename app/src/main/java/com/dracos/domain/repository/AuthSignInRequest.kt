package com.dracos.domain.repository

import android.content.IntentSender

sealed interface AuthSignInRequest {
    data class ConsentRequired(val intentSender: IntentSender) : AuthSignInRequest
    data object Completed : AuthSignInRequest
}
