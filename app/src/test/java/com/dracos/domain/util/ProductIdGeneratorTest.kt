package com.dracos.domain.util

import org.junit.Assert.assertEquals
import org.junit.Test

class ProductIdGeneratorTest {

    @Test
    fun `generates deterministic id from path`() {
        val id1 = ProductIdGenerator.generate(
            folderPathSegments = listOf("Promotional", "Cups", "Summer"),
            fileName = "floral_design.png",
        )
        val id2 = ProductIdGenerator.generate(
            folderPathSegments = listOf("Promotional", "Cups", "Summer"),
            fileName = "floral_design.png",
        )
        assertEquals(id1, id2)
        assertEquals("PCS-FD", id1.substringBeforeLast('-'))
    }

    @Test
    fun `different paths produce different ids`() {
        val a = ProductIdGenerator.generateFromFullPath("Cups/Design/a.png")
        val b = ProductIdGenerator.generateFromFullPath("Shirts/Design/a.png")
        assert(a != b)
    }
}
