package com.dracos.domain.util

import org.junit.Assert.assertEquals
import org.junit.Test

class DriveFolderIdTest {

    @Test
    fun normalize_bareId() {
        assertEquals("1yK7fKb9Bz0K10wDF2b16NJT0Dx7670MY", DriveFolderId.normalize("1yK7fKb9Bz0K10wDF2b16NJT0Dx7670MY"))
    }

    @Test
    fun normalize_fullDriveUrl() {
        assertEquals(
            "1yK7fKb9Bz0K10wDF2b16NJT0Dx7670MY",
            DriveFolderId.normalize("https://drive.google.com/drive/u/1/folders/1yK7fKb9Bz0K10wDF2b16NJT0Dx7670MY"),
        )
    }

    @Test
    fun normalize_urlWithQueryParams() {
        assertEquals(
            "abc123",
            DriveFolderId.normalize("https://drive.google.com/drive/folders/abc123?usp=sharing"),
        )
    }
}
