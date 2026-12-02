package dev.slimevr.unit

import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.databind.node.ObjectNode
import dev.slimevr.config.ConfigManager
import dev.slimevr.tracking.telemetry.TelemetryControl
import dev.slimevr.tracking.telemetry.TrackerTelemetryLogger
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path

class TelemetryControlTests {
	private val mapper = ObjectMapper()

	@Test
	fun `telemetry starts stops persists and prepares the real directory`(@TempDir temp: Path) {
		val configFile = temp.resolve("server.yml")
		val configManager = ConfigManager(configFile.toString()).apply { loadConfig() }
		val folder = temp.resolve("csv")
		configManager.vrConfig.telemetry.telemetryPath = folder.toString()
		configManager.vrConfig.telemetry.autoRecordOnStartup = true
		val control = TelemetryControl(configManager)

		try {
			val prepared = request(control, """{"action":"prepareFolder"}""")
			assertEquals(folder.toString(), prepared["path"].asText())
			assertTrue(Files.isDirectory(folder))
			assertTrue(request(control, """{"action":"set","enabled":true}""")["recording"].asBoolean())
			assertTrue(request(control, """{"action":"status"}""")["recording"].asBoolean())
			assertTrue(ConfigManager(configFile.toString()).apply { loadConfig() }.vrConfig.telemetry.recordTelemetry)

			assertFalse(request(control, """{"action":"set","enabled":false}""")["recording"].asBoolean())
			val saved = ConfigManager(configFile.toString()).apply { loadConfig() }.vrConfig.telemetry
			assertFalse(saved.recordTelemetry)
			assertFalse(saved.autoRecordOnStartup)

			assertTrue(request(control, """{"action":"set","enabled":true}""")["recording"].asBoolean())
			assertEquals(2L, Files.list(folder).use { it.count() })
		} finally {
			TrackerTelemetryLogger.stopSession()
		}
	}

	@Test
	fun `bad setting or blocked directory cannot start recording`(@TempDir temp: Path) {
		val configManager = ConfigManager(temp.resolve("server.yml").toString()).apply { loadConfig() }
		val file = Files.createFile(temp.resolve("not-a-directory"))
		configManager.vrConfig.telemetry.telemetryPath = file.toString()
		val control = TelemetryControl(configManager)

		assertTrue(request(control, """{"action":"set","enabled":"true"}""").has("error"))
		val failed = request(control, """{"action":"set","enabled":true}""")
		assertTrue(failed.has("error"))
		assertFalse(failed["recording"].asBoolean())
		assertFalse(configManager.vrConfig.telemetry.recordTelemetry)
		assertTrue(request(control, """{"action":"prepareFolder"}""").has("error"))
	}

	@Test
	fun `failed config write rolls back the recording change`(@TempDir temp: Path) {
		val configManager = ConfigManager(temp.resolve("server.yml").toString()).apply { loadConfig() }
		Files.createDirectory(temp.resolve("server.yml.tmp"))
		configManager.vrConfig.telemetry.telemetryPath = temp.resolve("csv").toString()
		val control = TelemetryControl(configManager)

		try {
			val failed = request(control, """{"action":"set","enabled":true}""")
			assertTrue(failed.has("error"))
			assertFalse(failed["recording"].asBoolean())
			assertFalse(configManager.vrConfig.telemetry.recordTelemetry)
		} finally {
			TrackerTelemetryLogger.stopSession()
		}
	}

	private fun request(control: TelemetryControl, json: String): ObjectNode =
		control.handle(mapper.readTree(json) as ObjectNode)
}
