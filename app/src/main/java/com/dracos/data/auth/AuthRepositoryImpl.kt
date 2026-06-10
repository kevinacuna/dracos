package com.dracos.data.auth

import android.content.Context
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInAccount
import com.google.android.gms.auth.api.signin.GoogleSignInClient
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.Scope
import com.dracos.domain.repository.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.tasks.await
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

    override fun isSignedIn(): Boolean =
        GoogleSignIn.getLastSignedInAccount(context) != null

    override suspend fun signIn(): Result<Unit> = runCatching {
        val account = GoogleSignIn.getLastSignedInAccount(context)
            ?: throw IllegalStateException("Launch sign-in intent from UI first")
        requireGranted(account)
    }

    override suspend fun getAccessToken(): Result<String> = runCatching {
        val account = GoogleSignIn.getLastSignedInAccount(context)
            ?: throw IllegalStateException("Not signed in")
        val token = com.google.android.gms.auth.GoogleAuthUtil
            .getToken(context, account.account, "oauth2:$DRIVE_READONLY_SCOPE")
        token
    }

    fun getSignInClient(): GoogleSignInClient = signInClient

    private fun requireGranted(account: GoogleSignInAccount) {
        val granted = GoogleSignIn.hasPermissions(account, Scope(DRIVE_READONLY_SCOPE))
        if (!granted) throw SecurityException("Drive scope not granted")
    }

    companion object {
        const val DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly"
    }
}
