package dev.slimevr.tracking.telemetry

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.node.JsonNodeFactory
import com.fasterxml.jackson.databind.node.ObjectNode
import dev.slimevr.config.ConfigManager
import io.eiren.util.logging.LogManager
import java.io.File

internal class TelemetryControl(private val configManager: ConfigManager) {
	@Synchronized
	fun handle(request: ObjectNode): ObjectNode {
		val config = configManager.vrConfig.telemetry
		val reply = JsonNodeFactory.instance.objectNode().put("type", "telemetry")
		val action = request.path("action").asText()
		reply.put("action", action)
		val error = when (action) {
			"status" -> null
			"set" -> setRecording(request.path("enabled"))
			"prepareFolder" -> try {
				TrackerTelemetryLogger.getTelemetryDirectory(config.telemetryPath)
				null
			} catch (e: Exception) {
				LogManager.warning("[TelemetryLogger] Unable to prepare telemetry directory: ${e.message}")
				"Could not create the telemetry folder."
			}
			else -> "Unknown telemetry action."
		}
		val recording = TrackerTelemetryLogger.isRecording()
		reply.put("recording", recording)
		reply.put("path", File(config.telemetryPath).absoluteFile.normalize().path)
		if (error != null) {
			reply.put("error", error)
		} else if (!recording && (config.recordTelemetry || config.autoRecordOnStartup)) {
			reply.put("error", "The telemetry writer is stopped. Check the server log.")
		}
		return reply
	}

	private fun setRecording(value: JsonNode): String? {
		if (!value.isBoolean) return "Expected a recording setting of true or false."
		val enabled = value.booleanValue()
		val config = configManager.vrConfig.telemetry
		val wasRecording = TrackerTelemetryLogger.isRecording()
		if (enabled && !wasRecording && TrackerTelemetryLogger.startSession(config.telemetryPath) == null) {
			return "Could not start telemetry recording. Check the server log."
		}

		val saved = synchronized(configManager) {
			val previous = config.recordTelemetry
			val previousAutoStart = config.autoRecordOnStartup
			config.recordTelemetry = enabled
			if (!enabled) config.autoRecordOnStartup = false
			configManager.saveConfig().also {
				if (!it) {
					config.recordTelemetry = previous
					config.autoRecordOnStartup = previousAutoStart
				}
			}
		}
		if (!saved) {
			if (enabled && !wasRecording) TrackerTelemetryLogger.stopSession()
			return "Could not save the telemetry setting. Check the server log."
		}
		if (!enabled) TrackerTelemetryLogger.stopSession()
		return null
	}
}
