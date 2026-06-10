package com.dracos.data.remote.drive

import com.google.gson.annotations.SerializedName
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

/** Google Drive API v3 DTOs — REST only, no Picker. */
data class DriveFileListResponse(
    @SerializedName("files") val files: List<DriveFile>?,
    @SerializedName("nextPageToken") val nextPageToken: String?,
)

data class DriveFile(
    @SerializedName("id") val id: String,
    @SerializedName("name") val name: String,
    @SerializedName("mimeType") val mimeType: String,
    @SerializedName("modifiedTime") val modifiedTime: String?,
    @SerializedName("parents") val parents: List<String>?,
    @SerializedName("trashed") val trashed: Boolean = false,
    @SerializedName("thumbnailLink") val thumbnailLink: String? = null,
    /** Set when the file lives in a shared drive; required for Changes API scoping. */
    @SerializedName("driveId") val driveId: String? = null,
) {
    val isFolder: Boolean get() = mimeType == MIME_FOLDER
    val isImage: Boolean get() = mimeType.startsWith("image/")
    val isCategoryModel: Boolean get() = name.equals(CATEGORY_MODEL_NAME, ignoreCase = true)

    companion object {
        const val MIME_FOLDER = "application/vnd.google-apps.folder"
        const val CATEGORY_MODEL_NAME = "model.glb"
    }
}

data class DriveChangesResponse(
    @SerializedName("changes") val changes: List<DriveChange>?,
    @SerializedName("newStartPageToken") val newStartPageToken: String?,
    @SerializedName("nextPageToken") val nextPageToken: String?,
)

data class DriveChange(
    @SerializedName("fileId") val fileId: String?,
    @SerializedName("removed") val removed: Boolean = false,
    @SerializedName("file") val file: DriveFile?,
)

data class StartPageTokenResponse(
    @SerializedName("startPageToken") val startPageToken: String,
)

interface GoogleDriveApi {
    @GET("files")
    suspend fun listFiles(
        @Header("Authorization") auth: String,
        @Query("q") query: String,
        @Query("fields") fields: String = FIELDS_LIST,
        @Query("pageSize") pageSize: Int = 1000,
        @Query("pageToken") pageToken: String? = null,
        @Query("corpora") corpora: String = "user",
        @Query("supportsAllDrives") supportsAllDrives: Boolean = true,
        @Query("includeItemsFromAllDrives") includeItemsFromAllDrives: Boolean = true,
    ): DriveFileListResponse

    @GET("files/{fileId}")
    suspend fun getFile(
        @Header("Authorization") auth: String,
        @Path("fileId") fileId: String,
        @Query("fields") fields: String = FIELDS_SINGLE,
        @Query("supportsAllDrives") supportsAllDrives: Boolean = true,
    ): DriveFile

    @GET("files/{fileId}")
    @Streaming
    suspend fun downloadFile(
        @Header("Authorization") auth: String,
        @Path("fileId") fileId: String,
        @Query("alt") alt: String = "media",
    ): Response<ResponseBody>

    @GET("changes/startPageToken")
    suspend fun getStartPageToken(
        @Header("Authorization") auth: String,
        @Query("supportsAllDrives") supportsAllDrives: Boolean = true,
        @Query("driveId") driveId: String? = null,
    ): StartPageTokenResponse

    @GET("changes")
    suspend fun listChanges(
        @Header("Authorization") auth: String,
        @Query("pageToken") pageToken: String,
        @Query("fields") fields: String = "changes(fileId,removed,file(id,name,mimeType,modifiedTime,parents,trashed)),newStartPageToken,nextPageToken",
        @Query("pageSize") pageSize: Int = 1000,
        @Query("supportsAllDrives") supportsAllDrives: Boolean = true,
        @Query("includeItemsFromAllDrives") includeItemsFromAllDrives: Boolean = true,
        @Query("driveId") driveId: String? = null,
    ): DriveChangesResponse

    companion object {
        const val FIELDS_LIST = "nextPageToken,files(id,name,mimeType,modifiedTime,parents,trashed,thumbnailLink)"
        const val FIELDS_SINGLE = "id,name,mimeType,modifiedTime,parents,trashed,driveId"
    }
}
