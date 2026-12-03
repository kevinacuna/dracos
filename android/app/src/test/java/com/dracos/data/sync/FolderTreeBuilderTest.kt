package com.dracos.data.sync

import com.dracos.data.remote.drive.DriveFile
import com.dracos.domain.model.ProductType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FolderTreeBuilderTest {

    @Test
    fun build_resolvesNestedPathsAndCounts() {
        val rootId = "root"
        val files = listOf(
            DriveFile(
                id = "cups_id",
                name = "Cups",
                mimeType = DriveFile.MIME_FOLDER,
                modifiedTime = "2026-01-01T00:00:00Z",
                parents = listOf(rootId),
            ),
            DriveFile(
                id = "summer_id",
                name = "Summer",
                mimeType = DriveFile.MIME_FOLDER,
                modifiedTime = "2026-01-01T00:00:00Z",
                parents = listOf("cups_id"),
            ),
            DriveFile(
                id = "img_1",
                name = "floral.png",
                mimeType = "image/png",
                modifiedTime = "2026-01-02T00:00:00Z",
                parents = listOf("summer_id"),
            ),
        )

        val tree = FolderTreeBuilder.build(rootId, files)

        assertEquals(2, tree.nodes.size)
        val cups = tree.nodes.first { it.driveId == "cups_id" }
        val summer = tree.nodes.first { it.driveId == "summer_id" }
        assertEquals("Cups", cups.path)
        assertEquals(0, cups.depth)
        assertEquals(1, cups.childCount)
        assertEquals("Cups/Summer", summer.path)
        assertEquals(1, summer.depth)
        assertEquals(1, summer.productCount)
        assertEquals(1, tree.imageFiles.size)
        assertEquals("Cups/Summer", tree.pathByDriveId["summer_id"])
    }

    @Test
    fun productType_fromPathMatchesEnglishAndSpanishFolders() {
        assertEquals(ProductType.CUP, ProductType.fromPath("Cups/Summer/a.png"))
        assertEquals(ProductType.CUP, ProductType.fromPath("Tazas/Verano/a.png"))
        assertEquals(ProductType.SHIRT, ProductType.fromPath("Shirts/Corp/logo.png"))
        assertEquals(ProductType.SHIRT, ProductType.fromPath("Camisas/logo.png"))
        assertEquals(ProductType.PENCIL, ProductType.fromPath("Pencils/School/s.png"))
        assertEquals(ProductType.GENERIC, ProductType.fromPath("Stickers/pack.png"))
    }

    @Test
    fun computeRetryDelayMs_capsAtSixtySeconds() {
        assertEquals(1_000L, computeRetryDelayMs(0))
        assertEquals(2_000L, computeRetryDelayMs(1))
        assertEquals(60_000L, computeRetryDelayMs(10))
        assertTrue(computeRetryDelayMs(3) == 8_000L)
    }
}
