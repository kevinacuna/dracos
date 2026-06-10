package com.dracos.data.remote.drive

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.HttpException
import okhttp3.ResponseBody.Companion.toResponseBody
import retrofit2.Response

class DriveApiErrorsTest {

    @Test
    fun staleChangeToken_detects404And410() {
        assertTrue(DriveApiErrors.isStaleChangeToken(httpError(404)))
        assertTrue(DriveApiErrors.isStaleChangeToken(httpError(410)))
        assertFalse(DriveApiErrors.isStaleChangeToken(httpError(403)))
    }

    @Test
    fun folderNotFound_isNotRetryable() {
        assertFalse(DriveApiErrors.isRetryable(httpError(404)))
        assertFalse(DriveApiErrors.isRetryable(httpError(403)))
    }

    @Test
    fun serverError_isRetryable() {
        assertTrue(DriveApiErrors.isRetryable(httpError(503)))
    }

    private fun httpError(code: Int): HttpException {
        val response = Response.error<String>(code, "error".toResponseBody())
        return HttpException(response)
    }
}
