package com.dracos.presentation.catalog

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                title = { Text(title) },
                navigationIcon = {
                    if (onBack != null) {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                        }
                    }
                },
                actions = {
                    if (!uiState.isSignedIn) {
                        IconButton(
                            onClick = viewModel::startSignIn,
                        ) {
                            Icon(
                                Icons.Default.AccountCircle,
                                contentDescription = stringResource(R.string.sign_in_with_google),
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
        Column(Modifier.fillMaxSize().padding(padding)) {
            if (!uiState.isSignedIn) {
                Text(
                    text = stringResource(R.string.offline_mode_banner),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }

            if (uiState.syncState is SyncState.Syncing || uiState.isLoading) {
                LinearProgressIndicator(Modifier.fillMaxWidth())
            }

            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                if (uiState.subsections.isNotEmpty()) {
                    item {
                        Text(
                            "Categories",
                            style = MaterialTheme.typography.titleMedium,
                        )
                    }
                    items(uiState.subsections, key = { it.driveId }) { node ->
                        CategoryRow(node = node, onClick = { onFolderClick(node) })
                    }
                }

                if (uiState.products.isNotEmpty()) {
                    item {
                        Text(
                            "Designs",
                            style = MaterialTheme.typography.titleMedium,
                            modifier = Modifier.padding(top = 8.dp),
                        )
                    }
                    item {
                        ProductGrid(
                            products = uiState.products,
                            onProductClick = onProductClick,
                        )
                    }
                }

                if (uiState.subsections.isEmpty() && uiState.products.isEmpty() && !uiState.isLoading) {
                    item {
                        EmptyCatalogState(
                            isSignedIn = uiState.isSignedIn,
                            onSignIn = viewModel::startSignIn,
                            onRetry = viewModel::refreshSync,
                        )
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
        Column(Modifier.padding(16.dp)) {
            Icon(Icons.Default.Folder, contentDescription = null)
            Text(node.name, style = MaterialTheme.typography.titleSmall)
            Text(
                "${node.childCount} subfolders · ${node.productCount} designs",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
fun ProductGrid(
    products: List<ProductItem>,
    onProductClick: (ProductItem) -> Unit,
    modifier: Modifier = Modifier,
    columns: Int = 2,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        products.chunked(columns).forEach { row ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                row.forEach { product ->
                    ProductGridItem(
                        product = product,
                        onClick = { onProductClick(product) },
                        modifier = Modifier.weight(1f),
                    )
                }
                repeat(columns - row.size) {
                    Spacer(Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
fun ProductGridItem(
    product: ProductItem,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Card(
        modifier = modifier
            .aspectRatio(1f)
            .clickable(onClick = onClick),
    ) {
        Box {
            val imagePath = product.thumbnailPath ?: product.localPath
            if (imagePath != null && File(imagePath).exists()) {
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
                            product.name,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(8.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun EmptyCatalogState(
    isSignedIn: Boolean,
    onSignIn: () -> Unit,
    onRetry: () -> Unit,
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.fillMaxWidth().padding(32.dp),
    ) {
        Icon(Icons.Default.Warning, contentDescription = null)
        Text("No catalog data yet", modifier = Modifier.padding(top = 8.dp))
        Text(
            if (isSignedIn) {
                "Pull to refresh or tap Sync to download designs from Google Drive."
            } else {
                "Sign in to sync from Google Drive, or browse previously downloaded designs after signing in once."
            },
            style = MaterialTheme.typography.bodySmall,
        )
        if (!isSignedIn) {
            Text(
                text = stringResource(R.string.sign_in_with_google),
                color = MaterialTheme.colorScheme.primary,
                style = MaterialTheme.typography.labelLarge,
                modifier = Modifier
                    .padding(top = 16.dp)
                    .clickable(onClick = onSignIn),
            )
        }
    }
}
