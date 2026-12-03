package com.dracos.data.auth

import android.content.Context
import android.content.Intent
import com.dracos.di.IoDispatcher
import com.dracos.domain.repository.AuthRepository
import com.dracos.domain.repository.AuthSignInRequest
import com.google.android.gms.auth.api.identity.AuthorizationClient
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Tasks
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class AuthRepositoryImpl @Inject constructor(
    @ApplicationContext private val context: Context,
    @IoDispatcher private val ioDispatcher: CoroutineDispatcher,
) : AuthRepository {

    private val prefs by lazy {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    private val authorizationClient: AuthorizationClient by lazy {
        Identity.getAuthorizationClient(context)
    }

    override suspend fun isSignedIn(): Boolean = withContext(ioDispatcher) {
        if (prefs.getBoolean(KEY_SIGNED_OUT, false)) return@withContext false
        runCatching {
            val result = Tasks.await(authorizationClient.authorize(buildAuthorizationRequest()))
            !result.hasResolution() && !result.accessToken.isNullOrBlank()
        }.getOrDefault(false)
    }

    override suspend fun getAccessToken(): Result<String> = withContext(ioDispatcher) {
        if (prefs.getBoolean(KEY_SIGNED_OUT, false)) {
            return@withContext Result.failure(IllegalStateException("Signed out"))
        }
        runCatching {
            val result = Tasks.await(authorizationClient.authorize(buildAuthorizationRequest()))
            if (result.hasResolution()) {
                throw IllegalStateException("Not signed in")
            }
            requireAccessToken(result)
        }
    }

    override suspend fun requestSignIn(): Result<AuthSignInRequest> = withContext(ioDispatcher) {
        runCatching {
            prefs.edit().putBoolean(KEY_SIGNED_OUT, false).apply()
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
        prefs.edit().putBoolean(KEY_SIGNED_OUT, false).apply()
    }

    override suspend fun signOut() {
        withContext(ioDispatcher) {
            prefs.edit().putBoolean(KEY_SIGNED_OUT, true).apply()
            runCatching {
                Tasks.await(Identity.getSignInClient(context).signOut())
            }
        }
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
        private const val PREFS_NAME = "dracos_auth_prefs"
        private const val KEY_SIGNED_OUT = "signed_out"
    }
}
