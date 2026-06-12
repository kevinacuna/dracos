package com.dracos.domain.util

import java.security.MessageDigest
import java.util.Locale

/**
 * Deterministic product ID from folder prefixes + file base name + path hash.
 *
 * Example:
 *   Path: Promotional/Cups/Summer/floral_design.png
 *   Folder prefixes: PRO, CUP, SUM  (first [DIR_PREFIX_LENGTH] chars per token, hyphenated)
 *   File base: FLORAL-DESIGN           (name without extension, tokens hyphenated)
 *   Path hash: a3f91c2b               (SHA-256 of full path, first 8 hex chars)
 *   Result: PRO-CUP-SUM-FLORAL-DESIGN-a3f91c2b
 *
 * Same inputs always produce the same ID across devices and sync cycles.
 */
object ProductIdGenerator {

    private val TOKEN_SPLIT = Regex("""[_\-\s.]+""")
    private val UNSAFE_CHARS = Regex("""[\\/:*?"<>|]+""")

    fun generate(folderPathSegments: List<String>, fileName: String): String {
        val folderPrefixes = folderPathSegments
            .filter { it.isNotBlank() }
            .map { segment -> folderPrefix(segment) }

        val fileBase = sanitizeFileBase(fileName)

        val fullPath = (folderPathSegments + fileName).joinToString("/")
        val pathHash = sha256Hex(fullPath).take(PATH_HASH_LENGTH)

        val parts = buildList {
            if (folderPrefixes.isEmpty()) {
                add("X")
            } else {
                addAll(folderPrefixes)
            }
            add(fileBase.ifEmpty { "X" })
            add(pathHash)
        }

        return parts.joinToString("-").uppercase(Locale.US)
    }

    fun generateFromFullPath(fullPath: String): String {
        val segments = fullPath.split('/').filter { it.isNotBlank() }
        if (segments.isEmpty()) {
            return "X-X-${sha256Hex(fullPath).take(PATH_HASH_LENGTH)}".uppercase(Locale.US)
        }
        val fileName = segments.last()
        val folders = segments.dropLast(1)
        return generate(folders, fileName)
    }

    private fun folderPrefix(segment: String): String =
        segment.trim()
            .split(TOKEN_SPLIT)
            .filter { it.isNotBlank() }
            .joinToString("-") { token ->
                token.take(DIR_PREFIX_LENGTH).uppercase(Locale.US)
            }

    private fun sanitizeFileBase(fileName: String): String {
        val baseName = fileName.substringBeforeLast('.')
        return baseName
            .split(TOKEN_SPLIT)
            .filter { it.isNotBlank() }
            .joinToString("-") { token ->
                token.replace(UNSAFE_CHARS, "").uppercase(Locale.US)
            }
    }

    private fun sha256Hex(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
        return digest.digest(input.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    }

    private const val DIR_PREFIX_LENGTH = 3
    private const val PATH_HASH_LENGTH = 8
}
