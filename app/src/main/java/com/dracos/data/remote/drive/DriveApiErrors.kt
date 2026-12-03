package com.dracos.data.remote.drive

import retrofit2.HttpException
import java.io.IOException

/** Maps Drive REST failures to actionable user-facing messages. */
object DriveApiErrors {

    fun toUserMessage(throwable: Throwable): String {
        val http = findHttpException(throwable)
        if (http != null) {
            return when (http.code()) {
                401 -> "Google sign-in expired. Sign out and sign in again."
                403 -> "No access to the Drive folder. Use the same Google account that owns it."
                404 -> "Drive folder not found. Check DRIVE_ROOT_FOLDER_ID in .env and sync Gradle."
                410 -> "Drive sync token expired. Retrying a full sync."
                in 500..599 -> "Google Drive is temporarily unavailable. Try again shortly."
                else -> "Drive sync failed (HTTP ${http.code()})."
            }
        }
        return when (throwable) {
            is IOException -> "Network error while syncing. Check your connection and try again."
            else -> throwable.message ?: "Sync failed"
        }
    }

    fun isStaleChangeToken(throwable: Throwable): Boolean {
        val http = findHttpException(throwable) ?: return false
        return http.code() == 404 || http.code() == 410
    }

    fun isRetryable(throwable: Throwable): Boolean {
        if (isStaleChangeToken(throwable)) return true
        val http = findHttpException(throwable) ?: return throwable is IOException
        return when (http.code()) {
            401, 403, 404 -> false
            in 500..599 -> true
            else -> false
        }
    }

    private fun findHttpException(throwable: Throwable): HttpException? {
        var current: Throwable? = throwable
        while (current != null) {
            if (current is HttpException) return current
            current = current.cause
        }
        return null
    }
}
