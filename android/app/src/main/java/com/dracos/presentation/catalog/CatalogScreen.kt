package com.dracos.presentation.catalog

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.dracos.R
import com.dracos.domain.model.CatalogNode
import com.dracos.domain.model.DownloadState
import com.dracos.domain.model.ProductItem
import com.dracos.domain.model.SyncState
import java.io.File

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CatalogScreen(
    title: String,
    viewModel: CatalogViewModel,
    folderDriveId: String? = null,
    onFolderClick: (CatalogNode) -> Unit,
    onProductClick: (ProductItem) -> Unit,
    onBack: (() -> Unit)?,
) {
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    var showFolderDialog by remember { mutableStateOf(false) }

    val signInLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartIntentSenderForResult(),
    ) { result ->
        viewModel.onSignInResult(result.data)
    }

    LaunchedEffect(viewModel) {
        viewModel.signInIntentSender.collect { intentSender ->
            signInLauncher.launch(IntentSenderRequest.Builder(intentSender).build())
        }
    }

    LaunchedEffect(uiState.syncState) {
        when (val state = uiState.syncState) {
            is SyncState.Error -> snackbar.showSnackbar(state.message)
            is SyncState.Info -> snackbar.showSnackbar(state.message)
            else -> Unit
        }
    }

    if (showFolderDialog) {
        DriveFolderConfigDialog(
            currentFolderId = uiState.driveRootFolderId,
            onDismiss = { showFolderDialog = false },
            onSave = { input ->
                showFolderDialog = false
                viewModel.updateDriveRootFolder(input)
            },
            onReset = {
                showFolderDialog = false
                viewModel.resetDriveRootFolder()
            },
        )
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = {
                    if (onBack != null) {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                        }
                    }
                },
                actions = {
                    if (folderDriveId == null) {
                        IconButton(onClick = { showFolderDialog = true }) {
                            Icon(
                                Icons.Default.CreateNewFolder,
                                contentDescription = "Configure Drive Folder",
                            )
                        }
                    }
                    if (!uiState.isSignedIn) {
                        IconButton(onClick = viewModel::startSignIn) {
                            Icon(
                                Icons.Default.AccountCircle,
                                contentDescription = stringResource(R.string.sign_in_with_google),
                            )
                        }
                    } else if (folderDriveId == null) {
                        IconButton(onClick = viewModel::signOut) {
                            Icon(
                                Icons.AutoMirrored.Filled.Logout,
                                contentDescription = "Sign out",
                            )
                        }
                    }
                    IconButton(onClick = viewModel::refreshSync) {
                        Icon(Icons.Default.Refresh, contentDescription = "Sync")
                    }
                },
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            if (!uiState.isSignedIn) {
                Text(
                    text = stringResource(R.string.offline_mode_banner),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 6.dp),
                )
            }

            if (uiState.isLoading && uiState.syncState !is SyncState.Syncing) {
                LinearProgressIndicator(Modifier.fillMaxWidth())
            }

            PullToRefreshBox(
                isRefreshing = uiState.syncState is SyncState.Syncing,
                onRefresh = viewModel::refreshSync,
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 156.dp),
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = uiState.searchQuery,
                                onValueChange = viewModel::setSearchQuery,
                                modifier = Modifier.fillMaxWidth(),
                                placeholder = { Text("Search designs, IDs, or folders…") },
                                leadingIcon = {
                                    Icon(Icons.Default.Search, contentDescription = null)
                                },
                                trailingIcon = {
                                    if (uiState.searchQuery.isNotEmpty()) {
                                        IconButton(onClick = { viewModel.setSearchQuery("") }) {
                                            Icon(Icons.Default.Close, contentDescription = "Clear search")
                                        }
                                    }
                                },
                                singleLine = true,
                            )

                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                FilterChip(
                                    selected = uiState.showFavoritesOnly,
                                    onClick = viewModel::toggleFavoritesFilter,
                                    label = {
                                        Text(
                                            if (uiState.favoriteCount > 0) {
                                                "Favorites (${uiState.favoriteCount})"
                                            } else {
                                                "Favorites"
                                            },
                                        )
                                    },
                                    leadingIcon = {
                                        Icon(
                                            imageVector = if (uiState.showFavoritesOnly) {
                                                Icons.Default.Favorite
                                            } else {
                                                Icons.Default.FavoriteBorder
                                            },
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                )
                            }
                        }
                    }

                    if (uiState.subsections.isNotEmpty()) {
                        item(span = { GridItemSpan(maxLineSpan) }) {
                            Text(
                                text = "Categories",
                                style = MaterialTheme.typography.titleMedium,
                                modifier = Modifier.padding(top = 4.dp),
                            )
                        }
                        items(
                            items = uiState.subsections,
                            key = { "folder_${it.driveId}" },
                            span = { GridItemSpan(maxLineSpan) },
                        ) { node ->
                            CategoryRow(node = node, onClick = { onFolderClick(node) })
                        }
                    }

                    if (uiState.products.isNotEmpty()) {
                        item(span = { GridItemSpan(maxLineSpan) }) {
                            Text(
                                text = if (uiState.showFavoritesOnly) "Favorite Designs" else "Designs",
                                style = MaterialTheme.typography.titleMedium,
                                modifier = Modifier.padding(top = 8.dp),
                            )
                        }
                        items(
                            items = uiState.products,
                            key = { "product_${it.id}" },
                        ) { product ->
                            ProductGridItem(
                                product = product,
                                onClick = { onProductClick(product) },
                                onToggleFavorite = { viewModel.toggleProductFavorite(product) },
                            )
                        }
                    }

                    if (uiState.subsections.isEmpty() && uiState.products.isEmpty() && !uiState.isLoading) {
                        item(span = { GridItemSpan(maxLineSpan) }) {
                            EmptyCatalogState(
                                isSignedIn = uiState.isSignedIn,
                                hasFilter = uiState.searchQuery.isNotBlank() || uiState.showFavoritesOnly,
                                onSignIn = viewModel::startSignIn,
                                onClearFilters = {
                                    viewModel.setSearchQuery("")
                                    if (uiState.showFavoritesOnly) viewModel.toggleFavoritesFilter()
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CategoryRow(node: CatalogNode, onClick: () -> Unit) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp),
    ) {
        Row(
            modifier = Modifier.padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Icon(
                Icons.Default.Folder,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
            )
            Column(Modifier.weight(1f)) {
                Text(node.name, style = MaterialTheme.typography.titleSmall)
                Text(
                    "${node.childCount} subfolders · ${node.productCount} designs",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
fun ProductGridItem(
    product: ProductItem,
    onClick: () -> Unit,
    onToggleFavorite: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Card(
        modifier = modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp),
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(1f),
            ) {
                val imagePath = product.thumbnailPath?.takeIf { File(it).exists() }
                    ?: product.localPath?.takeIf { File(it).exists() }
                if (imagePath != null) {
                    AsyncImage(
                        model = File(imagePath),
                        contentDescription = product.name,
                        modifier = Modifier.fillMaxSize(),
                        contentScale = ContentScale.Crop,
                    )
                } else {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        if (product.downloadState == DownloadState.DOWNLOADING) {
                            CircularProgressIndicator()
                        } else {
                            Text(
                                text = product.name,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.padding(12.dp),
                            )
                        }
                    }
                }

                IconButton(
                    onClick = onToggleFavorite,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.85f)),
                ) {
                    Icon(
                        imageVector = if (product.isFavorite) {
                            Icons.Default.Favorite
                        } else {
                            Icons.Default.FavoriteBorder
                        },
                        contentDescription = if (product.isFavorite) "Remove favorite" else "Add favorite",
                        tint = if (product.isFavorite) {
                            MaterialTheme.colorScheme.error
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        },
                        modifier = Modifier.size(18.dp),
                    )
                }
            }

            Column(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(
                    text = product.name,
                    style = MaterialTheme.typography.labelLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = product.id,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun EmptyCatalogState(
    isSignedIn: Boolean,
    hasFilter: Boolean,
    onSignIn: () -> Unit,
    onClearFilters: () -> Unit,
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .fillMaxWidth()
            .padding(32.dp),
    ) {
        Icon(Icons.Default.Warning, contentDescription = null)
        Text(
            text = if (hasFilter) "No matching designs" else "No catalog data yet",
            modifier = Modifier.padding(top = 8.dp),
            style = MaterialTheme.typography.titleSmall,
        )
        Text(
            text = when {
                hasFilter -> "Try adjusting your search query or turning off the Favorites filter."
                isSignedIn -> "Pull to refresh or tap Sync to download designs from Google Drive."
                else -> "Sign in to sync from Google Drive, or browse previously downloaded designs after signing in once."
            },
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = 4.dp),
        )
        if (hasFilter) {
            TextButton(onClick = onClearFilters, modifier = Modifier.padding(top = 12.dp)) {
                Text("Clear filters")
            }
        } else if (!isSignedIn) {
            TextButton(onClick = onSignIn, modifier = Modifier.padding(top = 12.dp)) {
                Text(stringResource(R.string.sign_in_with_google))
            }
        }
    }
}

@Composable
private fun DriveFolderConfigDialog(
    currentFolderId: String,
    onDismiss: () -> Unit,
    onSave: (String) -> Unit,
    onReset: () -> Unit,
) {
    var input by remember(currentFolderId) { mutableStateOf(currentFolderId) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Google Drive Root Folder") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Paste a Google Drive folder ID or full folder URL to switch catalogs.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = input,
                    onValueChange = { input = it },
                    label = { Text("Folder ID or URL") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSave(input) },
                enabled = input.isNotBlank(),
            ) {
                Text("Save & Sync")
            }
        },
        dismissButton = {
            Row {
                TextButton(onClick = onReset) {
                    Text("Reset")
                }
                TextButton(onClick = onDismiss) {
                    Text("Cancel")
                }
            }
        },
    )
}
