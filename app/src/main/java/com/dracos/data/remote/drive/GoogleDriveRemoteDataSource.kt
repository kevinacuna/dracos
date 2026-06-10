package com.dracos.data.remote.drive

import com.dracos.domain.model.SyncError
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Fetches the full folder tree under [rootFolderId] using paginated files.list.
 * For incremental updates, prefer [fetchChangesSince] via Changes API.
 */
@Singleton
class GoogleDriveRemoteDataSource @Inject constructor(
    private val api: GoogleDriveApi,
) {
    suspend fun resolveRootFolder(
        accessToken: String,
        rootFolderId: String,
    ): Result<String?> = withContext(Dispatchers.IO) {
        runCatching {
            val file = api.getFile(bearer(accessToken), rootFolderId)
            check(file.isFolder) { "Drive root must be a folder, not a file" }
            check(!file.trashed) { "Drive root folder is in trash" }
            file.driveId
        }
    }

    suspend fun fetchAllUnderRoot(
        accessToken: String,
        rootFolderId: String,
    ): Result<DriveSnapshot> = withContext(Dispatchers.IO) {
        runCatching {
            val auth = bearer(accessToken)
            val query = "'$rootFolderId' in parents and trashed = false"
            val allFiles = paginateFiles(auth, query)
            val descendants = mutableListOf<DriveFile>()
            val folderIds = allFiles.filter { it.isFolder }.map { it.id }.toMutableSet()
            folderIds.add(rootFolderId)

            var frontier = folderIds.toList()
            while (frontier.isNotEmpty()) {
                val batch = frontier.take(BATCH_SIZE)
                frontier = frontier.drop(BATCH_SIZE)
                for (folderId in batch) {
                    if (folderId == rootFolderId && descendants.isNotEmpty()) continue
                    val childQuery = "'$folderId' in parents and trashed = false"
                    val children = paginateFiles(auth, childQuery)
                    descendants.addAll(children)
                    frontier += children.filter { it.isFolder }.map { it.id }
                }
            }

            val combined = (allFiles + descendants).distinctBy { it.id }
            DriveSnapshot(
                rootFolderId = rootFolderId,
                files = combined.filter { !it.trashed },
            )
        }
    }

    /**
     * Efficient incremental path: walk changes since last token, filter to subtree.
     */
    suspend fun fetchChangesSince(
        accessToken: String,
        pageToken: String,
        rootFolderId: String,
        knownFolderIds: Set<String>,
        sharedDriveId: String? = null,
    ): Result<DriveChangesBatch> = withContext(Dispatchers.IO) {
        runCatching {
            val auth = bearer(accessToken)
            var token: String? = pageToken
            val changes = mutableListOf<DriveChange>()
            var newStartToken: String? = null

            while (token != null) {
                val response = api.listChanges(auth, token, driveId = sharedDriveId)
                changes.addAll(response.changes.orEmpty())
                newStartToken = response.newStartPageToken ?: newStartToken
                token = response.nextPageToken
            }

            val relevant = changes.filter { change ->
                val file = change.file
                when {
                    change.removed -> change.fileId in knownFolderIds
                    file == null -> false
                    file.isFolder -> isUnderRoot(file, rootFolderId, knownFolderIds)
                    file.isImage -> file.parents?.any { it in knownFolderIds || it == rootFolderId } == true
                    else -> false
                }
            }

            DriveChangesBatch(
                changes = relevant,
                newStartPageToken = newStartToken ?: pageToken,
            )
        }
    }

    suspend fun getStartPageToken(
        accessToken: String,
        sharedDriveId: String? = null,
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            api.getStartPageToken(bearer(accessToken), driveId = sharedDriveId).startPageToken
        }
    }

    suspend fun downloadFile(
        accessToken: String,
        fileId: String,
    ): Result<ByteArray> = withContext(Dispatchers.IO) {
        runCatching {
            val response = api.downloadFile(bearer(accessToken), fileId)
            if (!response.isSuccessful) {
                throw DriveDownloadException(fileId, response.code(), response.message())
            }
            response.body()?.bytes() ?: throw DriveDownloadException(fileId, response.code(), "Empty body")
        }
    }

    private suspend fun paginateFiles(auth: String, query: String): List<DriveFile> {
        val result = mutableListOf<DriveFile>()
        var pageToken: String? = null
        do {
            val page = api.listFiles(auth, query, pageToken = pageToken)
            result.addAll(page.files.orEmpty())
            pageToken = page.nextPageToken
        } while (pageToken != null)
        return result
    }

    private fun isUnderRoot(
        file: DriveFile,
        rootFolderId: String,
        knownFolderIds: Set<String>,
    ): Boolean {
        val parent = file.parents?.firstOrNull() ?: return false
        return parent == rootFolderId || parent in knownFolderIds
    }

    private fun bearer(token: String) = "Bearer $token"

    companion object {
        private const val BATCH_SIZE = 20
    }
}

data class DriveSnapshot(
    val rootFolderId: String,
    val files: List<DriveFile>,
)

data class DriveChangesBatch(
    val changes: List<DriveChange>,
    val newStartPageToken: String,
)

class DriveDownloadException(
    val fileId: String,
    val code: Int,
    message: String,
) : Exception("Drive download failed for $fileId ($code): $message")

fun DriveFile.parseModifiedTimeMillis(): Long =
    modifiedTime?.let { Instant.parse(it).toEpochMilli() } ?: 0L

fun DriveFile.toSyncError(message: String): SyncError = SyncError(
    driveFileId = id,
    message = message,
    retryable = true,
)
