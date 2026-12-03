package com.dracos.data.repository

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.dracos.BuildConfig
import com.dracos.domain.repository.DriveConfigRepository
import com.dracos.domain.util.DriveFolderId
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

private val Context.dracosConfigDataStore: DataStore<Preferences> by preferencesDataStore(name = "dracos_config")

@Singleton
class DriveConfigRepositoryImpl @Inject constructor(
    @ApplicationContext private val context: Context,
) : DriveConfigRepository {

    private val defaultRootId: String by lazy {
        DriveFolderId.normalize(BuildConfig.DRIVE_ROOT_FOLDER_ID)
    }

    override fun observeRootFolderId(): Flow<String> =
        context.dracosConfigDataStore.data.map { prefs ->
            prefs[KEY_DRIVE_ROOT_FOLDER_ID]?.takeIf { it.isNotBlank() } ?: defaultRootId
        }

    override suspend fun getRootFolderId(): String = observeRootFolderId().first()

    override suspend fun setRootFolderId(rawInput: String): Result<String> = runCatching {
        val normalized = DriveFolderId.normalize(rawInput)
        require(normalized.isNotBlank()) { "Please enter a valid Google Drive folder ID or URL." }
        context.dracosConfigDataStore.edit { prefs ->
            prefs[KEY_DRIVE_ROOT_FOLDER_ID] = normalized
        }
        normalized
    }

    override suspend fun resetRootFolderId() {
        context.dracosConfigDataStore.edit { prefs ->
            prefs.remove(KEY_DRIVE_ROOT_FOLDER_ID)
        }
    }

    companion object {
        private val KEY_DRIVE_ROOT_FOLDER_ID = stringPreferencesKey("drive_root_folder_id")
    }
}
