package dev.slimevr.unit

import dev.slimevr.osc.CHATBOX_MAX_LENGTH
import dev.slimevr.osc.fitChatboxEntries
import dev.slimevr.osc.isGuiChatboxIdle
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class ChatboxFallbackTests {
	@Test
	fun lowBatteryAlertIsCappedAtWholeEntries() {
		val entries = (1..30).map { "Tracker$it 9%" }
		val alert = fitChatboxEntries("⚠️ Low Batt: ", entries, ", ")!!
		assertTrue(alert.length <= CHATBOX_MAX_LENGTH)
		assertTrue(alert.removePrefix("⚠️ Low Batt: ").split(", ").all { it in entries })
		assertEquals("⚠️ Low Batt: Chest 5%, Hip 9%", fitChatboxEntries("⚠️ Low Batt: ", listOf("Chest 5%", "Hip 9%"), ", "))
	}

	@Test
	fun entryThatDoesNotFitIsDroppedNotCut() {
		assertEquals("🔋 IMU 1:87%", fitChatboxEntries("🔋 ", listOf("IMU 1:87%", "IMU 2:90%"), " ", max = 14))
		assertNull(fitChatboxEntries("🔋 ", listOf("IMU 1:87%"), " ", max = 6))
		assertNull(fitChatboxEntries("🔋 ", emptyList(), " "))
	}

	@Test
	fun fallbackWaitsAWholeIntervalAfterTheLastGuiSend() {
		val intervalMs = 30_000L
		assertTrue(isGuiChatboxIdle(5L, null, intervalMs))
		val last = 1_000_000_000L
		assertFalse(isGuiChatboxIdle(last + 29_000_000_000L, last, intervalMs))
		assertTrue(isGuiChatboxIdle(last + 31_000_000_000L, last, intervalMs))
		// nanoTime may be negative; only the difference matters.
		assertFalse(isGuiChatboxIdle(-5_000_000_000L, -10_000_000_000L, intervalMs))
	}
}
