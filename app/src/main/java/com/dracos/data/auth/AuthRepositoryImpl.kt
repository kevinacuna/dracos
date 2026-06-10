package com.dracos.data.auth

import android.content.Context
import android.content.Intent
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInAccount
import com.google.android.gms.auth.api.signin.GoogleSignInClient
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.Scope
import com.dracos.domain.repository.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class AuthRepositoryImpl @Inject constructor(
    @ApplicationContext private val context: Context,
) : AuthRepository {

    private val signInClient: GoogleSignInClient by lazy {
        val gso = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestEmail()
            .requestScopes(Scope(DRIVE_READONLY_SCOPE))
            .build()
        GoogleSignIn.getClient(context, gso)
    }

    override fun isSignedIn(): Boolean {
        val account = GoogleSignIn.getLastSignedInAccount(context) ?: return false
        return GoogleSignIn.hasPermissions(account, Scope(DRIVE_READONLY_SCOPE))
    }

    override fun createSignInIntent(): Intent = signInClient.signInIntent

    override fun completeSignInFromIntent(data: Intent?): Result<Unit> = runCatching {
        if (data == null) throw IllegalStateException("Sign-in cancelled")
        val task = GoogleSignIn.getSignedInAccountFromIntent(data)
        val account = task.getResult(ApiException::class.java)
        requireDriveScope(account)
    }

    override suspend fun getAccessToken(): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val account = GoogleSignIn.getLastSignedInAccount(context)
                ?: throw IllegalStateException("Not signed in")
            requireDriveScope(account)
            val androidAccount = account.account
                ?: throw IllegalStateException("No Google account on sign-in session")
            com.google.android.gms.auth.GoogleAuthUtil
                .getToken(context, androidAccount, "oauth2:$DRIVE_READONLY_SCOPE")
        }
    }

    private fun requireDriveScope(account: GoogleSignInAccount) {
        val granted = GoogleSignIn.hasPermissions(account, Scope(DRIVE_READONLY_SCOPE))
        if (!granted) throw SecurityException("Google Drive access was not granted")
    }

    companion object {
        const val DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly"
    }
}
