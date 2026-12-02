package dev.slimevr.unit

import dev.slimevr.config.config
import dev.slimevr.tracking.trackers.AdaptiveDriftCompensation
import dev.slimevr.tracking.trackers.AdaptiveDriftFreezeReason
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.TrackerPosition
import dev.slimevr.tracking.trackers.TrackerStatus
import dev.slimevr.tracking.trackers.udp.IMUType
import io.github.axisangles.ktmath.Quaternion
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import kotlin.math.PI

class AdaptiveDriftCompensationTests {
	private fun imu(id: Int, position: TrackerPosition): Tracker = Tracker(
		device = null,
		id = id,
		name = "imu-$id",
		trackerPosition = position,
		hasRotation = true,
		imuType = IMUType.UNKNOWN,
		allowReset = true,
		trackRotDirection = false,
	).apply {
		status = TrackerStatus.OK
		resetsHandler.allowDriftCompensation = true
	}

	private fun opticalHead(id: Int): Tracker = Tracker(
		device = null,
		id = id,
		name = "hmd-$id",
		trackerPosition = TrackerPosition.HEAD,
		hasPosition = true,
		hasRotation = true,
		isHmd = true,
		trackRotDirection = false,
	).apply { status = TrackerStatus.OK }

	@Test
	fun `stable pose learns slow torso yaw only with independent geometry`() {
		val target = imu(1, TrackerPosition.CHEST)
		val hip = imu(2, TrackerPosition.HIP)
		val hmd = opticalHead(3)
		val trackers = listOf(target, hip, hmd)
		val start = System.nanoTime()

		trackers.forEach {
			it.setRotation(Quaternion.IDENTITY)
			it.dataTick(start)
		}
		repeat(351) { index ->
			val yaw = index * 0.01f * PI.toFloat() / 180f
			target.setRotation(Quaternion.rotationAroundYAxis(yaw))
			val timestamp = start + index * 100_000_000L
			target.dataTick(timestamp)
			hmd.dataTick(timestamp)
			AdaptiveDriftCompensation.update(trackers, timestamp, 0.1f)
			if (index < 350) assertEquals(0f, target.resetsHandler.adaptiveYawCorrectionDegrees)
		}

		assertEquals(1, target.config.totalDriftObservations)
		assertEquals(2.1f, target.config.learnedDriftRateDegPerMin, 0.001f)
		assertTrue(target.resetsHandler.adaptiveYawCorrectionDegrees < 0f)
		AdaptiveDriftCompensation.clear(target)
	}

	@Test
	fun `a slow seated head turn does not become thigh drift`() {
		val thigh = imu(51, TrackerPosition.LEFT_UPPER_LEG)
		val hip = imu(52, TrackerPosition.HIP)
		val hmd = opticalHead(53)
		val trackers = listOf(thigh, hip, hmd)
		val start = System.nanoTime()
		hip.dataTick(start)

		repeat(351) { index ->
			val timestamp = start + index * 100_000_000L
			val yawDegrees = (index - 50).coerceAtLeast(0) * (8f / 300f)
			hmd.setRotation(Quaternion.rotationAroundYAxis(yawDegrees * PI.toFloat() / 180f))
			hmd.dataTick(timestamp)
			thigh.dataTick(timestamp)
			AdaptiveDriftCompensation.update(trackers, timestamp)
		}

		assertEquals(1, thigh.config.totalDriftObservations)
		assertEquals(0f, thigh.config.learnedDriftRateDegPerMin, 0.001f)
		assertEquals(0f, thigh.resetsHandler.adaptiveYawCorrectionDegrees, 0.001f)
	}

	@Test
	fun `large slow pose change cannot become a drift rate or live correction`() {
		val target = imu(21, TrackerPosition.CHEST)
		val hip = imu(22, TrackerPosition.HIP)
		val hmd = opticalHead(23)
		val trackers = listOf(target, hip, hmd)
		val start = System.nanoTime()
		hip.dataTick(start)
		repeat(351) { index ->
			val timestamp = start + index * 100_000_000L
			target.setRotation(Quaternion.rotationAroundYAxis(index * 0.04f * PI.toFloat() / 180f))
			target.dataTick(timestamp)
			hmd.dataTick(timestamp)
			AdaptiveDriftCompensation.update(trackers, timestamp)
		}

		assertEquals(0, target.config.totalDriftObservations)
		assertEquals(0f, target.resetsHandler.adaptiveYawCorrectionDegrees)
	}

	@Test
	fun `timeouts reference changes and stale optical data discard partial evidence`() {
		val target = imu(31, TrackerPosition.CHEST)
		val hip = imu(32, TrackerPosition.HIP)
		val hmd = opticalHead(33)
		val trackers = listOf(target, hip, hmd)
		val start = System.nanoTime()
		hip.dataTick(start)
		repeat(1001) { index ->
			val timestamp = start + index * 100_000_000L
			target.setRotation(Quaternion.rotationAroundYAxis(index * 0.01f * PI.toFloat() / 180f))
			target.dataTick(timestamp)
			if (index < 950) hmd.dataTick(timestamp)
			if (index == 300) target.status = TrackerStatus.TIMED_OUT
			if (index == 301) target.status = TrackerStatus.OK
			if (index == 610) hip.resetsHandler.invalidateDriftInterval()
			if (index == 900) target.setRotation(Quaternion(Float.NaN, 0f, 0f, 0f))
			AdaptiveDriftCompensation.update(trackers, timestamp)
			val status = AdaptiveDriftCompensation.statusFor(target, timestamp)
			when (index) {
				300, 900 -> assertEquals(AdaptiveDriftFreezeReason.PACKET_QUALITY, status.freezeReason)
				610 -> assertEquals(0L, status.stableDurationMs)
				961 -> assertEquals(AdaptiveDriftFreezeReason.NO_REFERENCE, status.freezeReason)
			}
		}

		assertEquals(0, target.config.totalDriftObservations)
		assertEquals(0f, target.resetsHandler.adaptiveYawCorrectionDegrees)
	}

	@Test
	fun `an IMU head cannot anchor a body-only drift window`() {
		val target = imu(41, TrackerPosition.CHEST)
		val peers = listOf(
			imu(42, TrackerPosition.NECK),
			imu(43, TrackerPosition.HIP),
			imu(44, TrackerPosition.HEAD),
		)
		val trackers = peers + target
		val start = System.nanoTime()
		repeat(351) { index ->
			val timestamp = start + index * 100_000_000L
			trackers.forEach { it.dataTick(timestamp) }
			AdaptiveDriftCompensation.update(trackers, timestamp)
		}

		assertEquals(0, target.config.totalDriftObservations)
		assertEquals(AdaptiveDriftFreezeReason.NO_REFERENCE, target.adaptiveDriftStatus.freezeReason)
	}

	@Test
	fun `chest and hip alone cannot establish absolute yaw`() {
		val target = imu(11, TrackerPosition.CHEST)
		val hip = imu(12, TrackerPosition.HIP)
		val trackers = listOf(target, hip)
		val start = System.nanoTime()

		repeat(351) { index ->
			val timestamp = start + index * 100_000_000L
			target.setRotation(Quaternion.rotationAroundYAxis(index * 0.01f * PI.toFloat() / 180f))
			target.dataTick(timestamp)
			hip.dataTick()
			AdaptiveDriftCompensation.update(trackers, timestamp, 0.1f)
		}

		assertEquals(0, target.config.totalDriftObservations)
		assertEquals(AdaptiveDriftFreezeReason.NO_REFERENCE, target.adaptiveDriftStatus.freezeReason)
		AdaptiveDriftCompensation.clear(target)
	}
}
