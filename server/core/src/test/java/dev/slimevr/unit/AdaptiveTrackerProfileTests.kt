package dev.slimevr.unit

import dev.slimevr.config.ConfigManager
import dev.slimevr.config.config
import dev.slimevr.math.Angle
import dev.slimevr.tracking.telemetry.TrackerTelemetryLogger
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.TrackerPosition
import dev.slimevr.tracking.trackers.TrackerStatus
import dev.slimevr.tracking.trackers.udp.IMUType
import io.github.axisangles.ktmath.Quaternion
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import kotlin.math.PI

class AdaptiveTrackerProfileTests {

	private fun createImuTracker(
		imu: IMUType = IMUType.UNKNOWN,
		name: String = "TestTracker",
		position: TrackerPosition = TrackerPosition.CHEST,
	): Tracker = Tracker(
		device = null,
		id = 1,
		name = name,
		trackerPosition = position,
		trackerNum = 0,
		hasPosition = false,
		hasRotation = true,
		isComputed = false,
		imuType = imu,
		allowReset = true,
		allowMounting = true,
		isHmd = false,
		trackRotDirection = false,
	).apply { status = TrackerStatus.OK }

	@Test
	fun `adaptive learning and correction default to enabled`() {
		val tracker = createImuTracker(name = "DefaultAdaptiveProfile")

		assertTrue(tracker.config.autoLearnDrift)
		assertFalse(tracker.config.adaptiveDriftLearningPaused)
		assertTrue(tracker.config.allowDriftCompensation == true)
		assertTrue(tracker.resetsHandler.allowDriftCompensation)
	}

	@Test
	fun `BNO tracker config defaults correction off but keeps explicit saved value`() {
		val tracker = createImuTracker(IMUType.BNO085, "BnoCorrectionDefault")
		tracker.readConfig(tracker.config)

		assertFalse(tracker.config.allowDriftCompensation == true)
		assertFalse(tracker.resetsHandler.allowDriftCompensation)

		tracker.config.allowDriftCompensation = true
		tracker.readConfig(tracker.config)
		assertTrue(tracker.resetsHandler.allowDriftCompensation)
	}

	@Test
	fun `unmeasured IMU profiles start at zero drift`() {
		for (profile in listOf("mpu6050", "bmi160", "lsm6_icm")) {
			val tracker = createImuTracker(name = "Preset-$profile")
			tracker.resetsHandler.setAdaptiveProfileOverride(profile)

			assertEquals(0f, tracker.config.learnedDriftRateDegPerMin, profile)
			assertEquals(0, tracker.config.totalDriftObservations, profile)
			assertEquals(0f, tracker.resetsHandler.adaptiveYawCorrectionDegrees, profile)
		}

		val tracker = createImuTracker(IMUType.MPU6050, "LegacyMPU6050Prior")
		tracker.config.learnedDriftRateDegPerMin = 4.5f
		tracker.resetsHandler.readAdaptiveProfile(tracker.config)
		assertEquals(0f, tracker.config.learnedDriftRateDegPerMin)
	}

	@Test
	fun `persisted measured drift keeps the rate without replaying an offline yaw offset`() {
		val tracker = createImuTracker(name = "RestoreMeasuredDrift")
		tracker.config.learnedDriftRateDegPerMin = 6.0f
		tracker.config.totalDriftObservations = 2
		tracker.config.adaptiveDriftLastAcceptedAt = System.currentTimeMillis() - 60_000L

		tracker.resetsHandler.readAdaptiveProfile(tracker.config)

		assertEquals(6.0f, tracker.config.learnedDriftRateDegPerMin)
		assertEquals(0f, tracker.resetsHandler.adaptiveYawCorrectionDegrees)
	}

	@Test
	fun `test BNO085 preset disables drift compensation`() {
		val tracker = createImuTracker(IMUType.BNO085, "PresetBNO")
		tracker.config.imuProfileOverride = "bno085"
		tracker.resetsHandler.readAdaptiveProfile(tracker.config)

		assertEquals(0.0f, tracker.config.learnedDriftRateDegPerMin, 0.001f)
		assertFalse(tracker.resetsHandler.compensateDrift)
	}

	@Test
	fun `test resetLearnedDrift clears learned drift`() {
		val tracker = createImuTracker(name = "ResetLearned")
		tracker.config.learnedDriftRateDegPerMin = 4.5f
		tracker.config.totalDriftObservations = 2

		tracker.resetsHandler.resetLearnedDrift()
		assertEquals(0.0f, tracker.config.learnedDriftRateDegPerMin, 0.001f)
		assertEquals(0, tracker.config.totalDriftObservations)
	}

	@Test
	fun `test profile override is applied and replaces active baseline`() {
		val tracker = createImuTracker(name = "ProfileOverride")

		tracker.resetsHandler.setAdaptiveProfileOverride("mpu6050")
		assertEquals("mpu6050", tracker.config.imuProfileOverride)
		assertEquals(0f, tracker.config.learnedDriftRateDegPerMin)
		assertFalse(tracker.resetsHandler.compensateDrift)

		tracker.resetsHandler.setAdaptiveProfileOverride("bno085")
		assertEquals("bno085", tracker.config.imuProfileOverride)
		assertEquals(0.0f, tracker.config.learnedDriftRateDegPerMin, 0.001f)
		assertFalse(tracker.resetsHandler.compensateDrift)
	}

	@Test
	fun `high confidence sensor observation updates persistent drift`() {
		val tracker = createImuTracker(name = "DriftObservation")
		tracker.config.learnedDriftRateDegPerMin = 0.0f

		tracker.resetsHandler.learnDriftObservation(PI.toFloat() / 180f, 60_000L, 1.0f)

		assertEquals(0.35f, tracker.config.learnedDriftRateDegPerMin, 0.001f)
		assertEquals(1, tracker.config.totalDriftObservations)
	}

	@Test
	fun `low confidence short and extreme observations are ignored`() {
		val tracker = createImuTracker(name = "DriftObservationFilters")
		tracker.config.learnedDriftRateDegPerMin = 1.5f

		tracker.resetsHandler.learnDriftObservation(PI.toFloat() / 6f, 60_000L, 0.5f)
		tracker.resetsHandler.learnDriftObservation(PI.toFloat() / 18f, 1_000L, 1.0f)
		tracker.resetsHandler.learnDriftObservation(PI.toFloat() / 3f, 60_000L, 1.0f)

		assertEquals(1.5f, tracker.config.learnedDriftRateDegPerMin, 0.001f)
		assertEquals(0, tracker.config.totalDriftObservations)
	}

	@Test
	fun `load enables legacy adaptive learning once and keeps later opt outs`(@TempDir directory: Path) {
		val path = directory.resolve("vrconfig.yml")
		Files.writeString(
			path,
			"""
			modelVersion: "15"
			trackers:
			  legacy:
			    autoLearnDrift: false
			  optedOut:
			    autoLearnDrift: false
			    adaptiveDriftOptInMigrated: true
			  missingSetting: {}
			""".trimIndent(),
		)

		val configManager = ConfigManager(path.toString())
		configManager.loadConfig()
		val trackers = configManager.vrConfig.getTrackers()
		assertTrue(trackers.getValue("legacy").autoLearnDrift)
		assertFalse(trackers.getValue("optedOut").autoLearnDrift)
		assertTrue(trackers.getValue("missingSetting").autoLearnDrift)

		trackers.getValue("legacy").autoLearnDrift = false
		assertTrue(configManager.saveConfig())
		configManager.loadConfig()
		assertFalse(configManager.vrConfig.getTrackers().getValue("legacy").autoLearnDrift)
	}

	@Test
	fun `folded nonfinite paused and timed out observations are rejected`() {
		val tracker = createImuTracker(name = "AdaptiveBounds")
		val resets = tracker.resetsHandler
		val smallYaw = Angle.ofDeg(1f).toRad()

		assertFalse(resets.learnDriftObservation(Angle.ofDeg(180f).toRad(), 30_000L, 1f))
		assertFalse(resets.learnDriftObservation(Float.MAX_VALUE, 60_000L, 1f))
		assertFalse(resets.learnDriftObservation(smallYaw, 60_000L, Float.NaN))
		tracker.config.autoLearnDrift = false
		assertFalse(resets.learnDriftObservation(smallYaw, 60_000L, 1f))
		tracker.config.autoLearnDrift = true
		tracker.config.adaptiveDriftLearningPaused = true
		assertFalse(resets.learnDriftObservation(smallYaw, 60_000L, 1f))
		tracker.config.adaptiveDriftLearningPaused = false
		tracker.status = TrackerStatus.TIMED_OUT
		assertFalse(resets.learnDriftObservation(smallYaw, 60_000L, 1f))
		assertEquals(0, tracker.config.totalDriftObservations)
	}

	@Test
	fun `invalid saved and rollback models cannot poison corrections`() {
		val tracker = createImuTracker(name = "InvalidDriftProfile")
		val config = tracker.config
		val resets = tracker.resetsHandler
		config.learnedDriftRateDegPerMin = Float.NaN
		config.totalDriftObservations = 5
		resets.readAdaptiveProfile(config)
		assertEquals(0f, config.learnedDriftRateDegPerMin)
		assertEquals(0, config.totalDriftObservations)
		assertEquals(0f, resets.adaptiveYawCorrectionDegrees)

		config.hasPreviousAdaptiveDriftModel = true
		config.previousLearnedDriftRateDegPerMin = Float.POSITIVE_INFINITY
		assertFalse(resets.restorePreviousAdaptiveDriftModel())
		resets.resetLearnedDrift()
		assertFalse(config.hasPreviousAdaptiveDriftModel)

		repeat(200) { resets.setAdaptiveYawCorrectionTarget(Float.MAX_VALUE, 0.1f) }
		assertEquals(45f, resets.adaptiveYawCorrectionDegrees, 0.01f)
	}

	@Test
	fun `manual full reset rebases active corrections without deleting the learned rate`() {
		val tracker = createImuTracker(name = "ManualResetRebase")
		tracker.config.learnedDriftRateDegPerMin = 2.0f
		tracker.config.totalDriftObservations = 2
		tracker.stayAligned.yawCorrection = Angle.ofDeg(8f)
		repeat(40) {
			tracker.resetsHandler.setAdaptiveYawCorrectionTarget(Angle.ofDeg(12f).toRad(), 0.1f)
		}

		tracker.setRotation(Quaternion.IDENTITY)
		tracker.resetsHandler.resetFull(Quaternion.IDENTITY)

		assertEquals(2.0f, tracker.config.learnedDriftRateDegPerMin, 0.001f)
		assertEquals(0.0f, tracker.resetsHandler.adaptiveYawCorrectionDegrees, 0.001f)
		assertEquals(0.0f, tracker.stayAligned.yawCorrection.toDeg(), 0.001f)
		assertEquals(0.0f, tracker.getRotation().toEulerAngles(io.github.axisangles.ktmath.EulerOrder.YZX).y, 0.001f)
	}

	@Test
	fun `mounting reset does not bake adaptive or stay aligned yaw into feet and torso alignment`() {
		val baseline = createImuTracker(name = "MountingResetBaseline", position = TrackerPosition.LEFT_FOOT)
		val corrected = createImuTracker(name = "MountingResetCorrected", position = TrackerPosition.LEFT_FOOT)
		val rawMountingPose = Quaternion(0.707f, 0.707f, 0f, 0f)

		baseline.setRotation(Quaternion.IDENTITY)
		corrected.setRotation(Quaternion.IDENTITY)
		baseline.resetsHandler.resetFull(Quaternion.IDENTITY)
		corrected.resetsHandler.resetFull(Quaternion.IDENTITY)
		corrected.stayAligned.yawCorrection = Angle.ofDeg(8f)
		repeat(40) {
			corrected.resetsHandler.setAdaptiveYawCorrectionTarget(Angle.ofDeg(12f).toRad(), 0.1f)
		}

		baseline.setRotation(rawMountingPose)
		corrected.setRotation(rawMountingPose)
		baseline.resetsHandler.resetMounting(Quaternion.IDENTITY)
		corrected.resetsHandler.resetMounting(Quaternion.IDENTITY)

		assertTrue(TrackerTestUtils.quatApproxEqual(baseline.resetsHandler.mountRotFix, corrected.resetsHandler.mountRotFix, 0.001f))
		assertTrue(TrackerTestUtils.quatApproxEqual(baseline.getRotation(), corrected.getRotation(), 0.001f))
	}

	@Test
	fun `test telemetry logger start and stop`(@TempDir directory: Path) {
		val dir = TrackerTelemetryLogger.getTelemetryDirectory(directory.toString())
		assertTrue(dir.exists())

		val file = TrackerTelemetryLogger.startSession(dir.path)
		assertTrue(TrackerTelemetryLogger.isRecording())
		assertTrue(file != null && file.exists())

		val stopped = TrackerTelemetryLogger.stopSession()
		assertEquals(file, stopped)
		assertFalse(TrackerTelemetryLogger.isRecording())
	}
}
