package com.dracos.domain.util

import java.security.MessageDigest
import java.util.Locale

/**
 * Deterministic product ID from folder initials + file initials + path hash.
 *
 * Example:
 *   Path: Promotional/Cups/Summer/floral_design.png
 *   Folder initials: PCS  (Promotional, Cups, Summer)
 *   File initials: FD     (floral, design — split on _-. and whitespace)
 *   Path hash: a3f91c2b   (SHA-256 of full path, first 8 hex chars)
 *   Result: PCS-FD-a3f91c2b
 *
 * Same inputs always produce the same ID across devices and sync cycles.
 */
object ProductIdGenerator {

    private val TOKEN_SPLIT = Regex("""[_\-\s.]+""")

    fun generate(folderPathSegments: List<String>, fileName: String): String {
        val folderInitials = folderPathSegments
            .filter { it.isNotBlank() }
            .joinToString("") { segment ->
                segment.trim().firstOrNull()?.uppercaseChar()?.toString() ?: ""
            }

        val baseName = fileName.substringBeforeLast('.')
        val fileInitials = baseName
            .split(TOKEN_SPLIT)
            .filter { it.isNotBlank() }
            .joinToString("") { token ->
                token.first().uppercaseChar().toString()
            }

        val fullPath = (folderPathSegments + fileName).joinToString("/")
        val pathHash = sha256Hex(fullPath).take(PATH_HASH_LENGTH)

        return buildString {
            append(folderInitials.ifEmpty { "X" })
            append('-')
            append(fileInitials.ifEmpty { "X" })
            append('-')
            append(pathHash)
        }.uppercase(Locale.US)
    }

    fun generateFromFullPath(fullPath: String): String {
        val segments = fullPath.split('/').filter { it.isNotBlank() }
        if (segments.isEmpty()) return "X-X-${sha256Hex(fullPath).take(PATH_HASH_LENGTH)}"
        val fileName = segments.last()
        val folders = segments.dropLast(1)
        return generate(folders, fileName)
    }

    private fun sha256Hex(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
        return digest.digest(input.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    }

    private const val PATH_HASH_LENGTH = 8
}
