package com.dracos.domain.util

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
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
        assertEquals("PRO-CUP-SUM-FLORAL-DESIGN", id1.substringBeforeLast('-'))
    }

    @Test
    fun `different paths produce different ids`() {
        val a = ProductIdGenerator.generateFromFullPath("Cups/Design/a.png")
        val b = ProductIdGenerator.generateFromFullPath("Shirts/Design/a.png")
        assertNotEquals(a, b)
    }

    @Test
    fun `uses full folder name when shorter than prefix length`() {
        val id = ProductIdGenerator.generate(
            folderPathSegments = listOf("Cu", "AB"),
            fileName = "design.png",
        )
        assertEquals("CU-AB-DESIGN", id.substringBeforeLast('-'))
    }

    @Test
    fun `sanitizes file name with spaces and special chars`() {
        val id = ProductIdGenerator.generate(
            folderPathSegments = listOf("Cups"),
            fileName = "My Design (v2).png",
        )
        assertEquals("CUP-MY-DESIGN-(V2)", id.substringBeforeLast('-'))
    }

    @Test
    fun `file at root uses X folder placeholder`() {
        val id = ProductIdGenerator.generate(
            folderPathSegments = emptyList(),
            fileName = "standalone.png",
        )
        assertEquals("X-STANDALONE", id.substringBeforeLast('-'))
    }

    @Test
    fun `hyphenates each directory and file token`() {
        val id = ProductIdGenerator.generate(
            folderPathSegments = listOf("Print Designs", "Cups"),
            fileName = "floral_design.png",
        )
        assertEquals("PRI-DES-CUP-FLORAL-DESIGN", id.substringBeforeLast('-'))
    }

    @Test
    fun `generateFromFullPath splits folders and file correctly`() {
        val direct = ProductIdGenerator.generate(
            folderPathSegments = listOf("Cups", "Summer"),
            fileName = "floral.png",
        )
        val fromPath = ProductIdGenerator.generateFromFullPath("Cups/Summer/floral.png")
        assertEquals(direct, fromPath)
    }
}
