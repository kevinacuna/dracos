package com.dracos.presentation.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import com.dracos.presentation.catalog.CatalogScreen
import com.dracos.presentation.catalog.CatalogViewModel
import com.dracos.presentation.catalog.ProductDetailScreen
import com.dracos.presentation.catalog.ProductDetailViewModel
import com.dracos.presentation.landing.LandingScreen

@Composable
fun DracosNavHost(
    navController: NavHostController = rememberNavController(),
) {
    NavHost(
        navController = navController,
        startDestination = CatalogRoute.Landing,
    ) {
        composable<CatalogRoute.Landing> {
            LandingScreen(
                onContinue = {
                    navController.navigate(CatalogRoute.Root) {
                        popUpTo(CatalogRoute.Landing) { inclusive = true }
                    }
                },
            )
        }

        composable<CatalogRoute.Root> {
            val viewModel: CatalogViewModel = hiltViewModel()
            CatalogScreen(
                title = "Catalog",
                viewModel = viewModel,
                onFolderClick = { node ->
                    navController.navigate(
                        CatalogRoute.Folder(driveId = node.driveId, title = node.name),
                    )
                },
                onProductClick = { product ->
                    navController.navigate(CatalogRoute.ProductDetail(product.id))
                },
                onBack = null,
            )
        }

        composable<CatalogRoute.Folder> { entry ->
            val route = entry.toRoute<CatalogRoute.Folder>()
            val viewModel: CatalogViewModel = hiltViewModel(
                key = catalogRouteKey(route),
            )
            CatalogScreen(
                title = route.title,
                viewModel = viewModel,
                folderDriveId = route.driveId,
                onFolderClick = { node ->
                    navController.navigate(
                        CatalogRoute.Folder(driveId = node.driveId, title = node.name),
                    )
                },
                onProductClick = { product ->
                    navController.navigate(CatalogRoute.ProductDetail(product.id))
                },
                onBack = { navController.popBackStack() },
            )
        }

        composable<CatalogRoute.ProductDetail> { entry ->
            val route = entry.toRoute<CatalogRoute.ProductDetail>()
            val viewModel: ProductDetailViewModel = hiltViewModel(
                key = catalogRouteKey(route),
            )
            ProductDetailScreen(
                productId = route.productId,
                viewModel = viewModel,
                onBack = { navController.popBackStack() },
            )
        }
    }
}
