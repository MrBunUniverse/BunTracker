package dev.slimevr.unit

import dev.slimevr.osc.CHATBOX_MAX_LENGTH
import dev.slimevr.osc.fitChatboxEntries
import dev.slimevr.osc.isChatboxFallbackDue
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
	fun suppressedCheckDoesNotDelayFallbackBeyondTheLastGuiSendPlusInterval() {
		val intervalMs = 30_000L
		val lastBattery = -40_000_000_000L
		val lastGui = -10_000_000_000L
		val fallbackDue = 20_000_000_000L
		assertTrue(isChatboxFallbackDue(5L, null, null, intervalMs))
		assertFalse(isChatboxFallbackDue(-5_000_000_000L, lastBattery, lastGui, intervalMs))
		assertFalse(isChatboxFallbackDue(fallbackDue - 1, lastBattery, lastGui, intervalMs))
		assertTrue(isChatboxFallbackDue(fallbackDue, lastBattery, lastGui, intervalMs))
		assertFalse(isChatboxFallbackDue(fallbackDue + 1, fallbackDue, lastGui, intervalMs))
	}
}
