package com.dracos.data.auth

import android.content.Context
import android.content.Intent
import com.google.android.gms.auth.api.identity.AuthorizationClient
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Tasks
import com.dracos.domain.repository.AuthRepository
import com.dracos.domain.repository.AuthSignInRequest
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class AuthRepositoryImpl @Inject constructor(
    @ApplicationContext private val context: Context,
) : AuthRepository {

    private val authorizationClient: AuthorizationClient by lazy {
        Identity.getAuthorizationClient(context)
    }

    override suspend fun isSignedIn(): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val result = Tasks.await(authorizationClient.authorize(buildAuthorizationRequest()))
            !result.hasResolution() && !result.accessToken.isNullOrBlank()
        }.getOrDefault(false)
    }

    override suspend fun getAccessToken(): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val result = Tasks.await(authorizationClient.authorize(buildAuthorizationRequest()))
            if (result.hasResolution()) {
                throw IllegalStateException("Not signed in")
            }
            requireAccessToken(result)
        }
    }

    override suspend fun requestSignIn(): Result<AuthSignInRequest> = withContext(Dispatchers.IO) {
        runCatching {
            val result = Tasks.await(authorizationClient.authorize(buildAuthorizationRequest()))
            if (result.hasResolution()) {
                val pendingIntent = result.pendingIntent
                    ?: throw IllegalStateException("Google Drive consent required but no authorization UI was provided")
                AuthSignInRequest.ConsentRequired(pendingIntent.intentSender)
            } else {
                requireAccessToken(result)
                AuthSignInRequest.Completed
            }
        }
    }

    override fun completeSignInFromIntent(data: Intent?): Result<Unit> = runCatching {
        if (data == null) throw IllegalStateException("Sign-in cancelled")
        val result = authorizationClient.getAuthorizationResultFromIntent(data)
        requireAccessToken(result)
    }

    private fun buildAuthorizationRequest(): AuthorizationRequest =
        AuthorizationRequest.builder()
            .setRequestedScopes(listOf(Scope(DRIVE_READONLY_SCOPE)))
            .build()

    private fun requireAccessToken(result: AuthorizationResult): String {
        val token = result.accessToken
        if (token.isNullOrBlank()) {
            throw SecurityException("Google Drive access was not granted")
        }
        return token
    }

    companion object {
        const val DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly"
    }
}
