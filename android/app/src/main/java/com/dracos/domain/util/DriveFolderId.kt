package com.dracos.domain.util

/** Normalizes [DRIVE_ROOT_FOLDER_ID] from .env — accepts a bare ID or a full Drive folder URL. */
object DriveFolderId {
    fun normalize(raw: String): String {
        val trimmed = raw.trim().trim('"', '\'')
        val foldersMarker = "/folders/"
        val markerIndex = trimmed.indexOf(foldersMarker)
        if (markerIndex >= 0) {
            return trimmed
                .substring(markerIndex + foldersMarker.length)
                .substringBefore('?')
                .substringBefore('/')
                .trim()
        }
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            throw IllegalArgumentException(
                "Could not parse folder ID from URL. Use the ID only or a URL ending in /folders/ID",
            )
        }
        return trimmed
    }
}
