package dev.slimevr.tracking.trackers

import dev.slimevr.config.config
import io.github.axisangles.ktmath.Quaternion
import java.util.IdentityHashMap
import kotlin.math.abs
import kotlin.math.max

enum class AdaptiveDriftMode {
	DISABLED,
	MONITORING,
	LEARNING,
	APPLIED,
	FROZEN,
	RECOVERING,
}

enum class AdaptiveDriftFreezeReason {
	NONE,
	NO_REFERENCE,
	MOVING,
	PACKET_QUALITY,
	REFERENCE_DISAGREEMENT,
	LOW_CONFIDENCE,
	RECOVERY,
	PAUSED,
}

data class AdaptiveDriftStatus(
	val mode: AdaptiveDriftMode,
	val confidence: Float,
	val stableDurationMs: Long,
	val learnedRateDegPerMin: Float,
	val appliedCorrectionDeg: Float,
	val acceptedObservations: Int,
	val freezeReason: AdaptiveDriftFreezeReason,
)

/**
 * Server-side, yaw-first stable-pose learner.
 *
 * This is intentionally separate from Stay Aligned. Stay Aligned may make
 * short-term motion corrections; this learner only observes pre-adaptive data
 * and persists a model after a long, high-confidence evidence window.
 */
object AdaptiveDriftCompensation {
	private const val UPDATE_INTERVAL_NANOS = 10_000_000L // 100 Hz maximum
	private const val MAX_UPDATE_GAP_NANOS = 1_000_000_000L
	private const val STABLE_START_MS = 5_000L
	private const val EVIDENCE_WINDOW_MS = 30_000L
	private const val MAX_REFERENCE_DISAGREEMENT_RAD = 12f * (Math.PI.toFloat() / 180f)
	private const val MIN_CONFIDENCE = 0.75f

	private val torsoPositions = setOf(
		TrackerPosition.NECK,
		TrackerPosition.UPPER_CHEST,
		TrackerPosition.CHEST,
		TrackerPosition.WAIST,
		TrackerPosition.HIP,
	)

	private val states = IdentityHashMap<Tracker, State>()
	private val stabilityEstimator = PoseStabilityEstimator()
	private var lastUpdateNanos = 0L

	private data class State(
		var mode: AdaptiveDriftMode = AdaptiveDriftMode.MONITORING,
		var reason: AdaptiveDriftFreezeReason = AdaptiveDriftFreezeReason.NO_REFERENCE,
		var stableSinceNanos: Long = 0L,
		var evidenceSinceNanos: Long = 0L,
		var evidenceResidualRad: Float = 0f,
		var evidenceSampleNanos: Long = 0L,
		var baselineCorrectionRad: Float = 0f,
		var acceptedCorrectionRad: Float? = null,
		var confidence: Float = 0f,
		var acceptedObservations: Int = 0,
		var signature: List<ReferenceSignature> = emptyList(),
		val baseline: IdentityHashMap<Tracker, Quaternion> = IdentityHashMap(),
	)

	private data class ReferenceSignature(
		val tracker: Tracker,
		val position: TrackerPosition?,
		val revision: Long,
	)

	/** Builds one shared, bounded-rate snapshot for all physical IMU trackers. */
	@Synchronized
	fun update(trackers: List<Tracker>, nowNanos: Long = System.nanoTime(), deltaTimeSeconds: Float = 0.01f) {
		val elapsedNanos = nowNanos - lastUpdateNanos
		if (lastUpdateNanos != 0L && elapsedNanos in 0L until UPDATE_INTERVAL_NANOS) return
		if (lastUpdateNanos != 0L && elapsedNanos !in 0L..MAX_UPDATE_GAP_NANOS) {
			states.values.forEach(::resetObservationWindow)
		}
		val elapsedSeconds = if (lastUpdateNanos == 0L) deltaTimeSeconds else elapsedNanos / 1_000_000_000f
		lastUpdateNanos = nowNanos
		val dt = elapsedSeconds.coerceIn(0.001f, 0.1f)
		states.keys.retainAll(trackers)

		for (target in trackers) {
			if (!target.resetsHandler.canLearnAdaptiveDrift() || target.latestRotationSampleNanos == 0L ||
				target.trackerPosition == null || target.isInternal || target.isComputed
			) {
				states.remove(target)
				continue
			}

			val state = states.getOrPut(target) { State() }
			if (target.recovery.activeForSkeleton) {
				freeze(state, AdaptiveDriftFreezeReason.RECOVERY)
				state.mode = AdaptiveDriftMode.RECOVERING
				continue
			}
			if (target.status != TrackerStatus.OK || target.needReset) {
				freeze(state, AdaptiveDriftFreezeReason.PACKET_QUALITY)
				continue
			}

			val references = selectReferences(target, trackers, nowNanos)
			if (references.none(::isWorldAnchor) || references.all(::isWorldAnchor)) {
				freeze(state, AdaptiveDriftFreezeReason.NO_REFERENCE)
				continue
			}
			val stability = stabilityEstimator.evaluate(target, references, nowNanos)
			if (!stability.stable) {
				freeze(state, stability.reason)
				continue
			}

			val participants = references + target
			val signature = participants.map {
				ReferenceSignature(it, it.trackerPosition, it.resetsHandler.adaptiveReferenceRevision)
			}
			val rotations = participants.associateWith {
				it.resetsHandler.getReferenceAdjustedRotationBeforeDrift(it.getRawRotation())
			}
			if (rotations.values.any { !hasUsableRotation(it) }) {
				freeze(state, AdaptiveDriftFreezeReason.PACKET_QUALITY)
				continue
			}
			if (state.signature != signature) {
				resetObservationWindow(state)
				state.signature = signature
				state.baseline.putAll(rotations)
				state.stableSinceNanos = nowNanos
			}

			val yawDeltas = participants.mapNotNull {
				it.resetsHandler.pureYawDelta(rotations.getValue(it), state.baseline.getValue(it))
			}
			if (yawDeltas.size != participants.size) {
				freeze(state, AdaptiveDriftFreezeReason.MOVING)
				continue
			}

			val referenceDeltas = yawDeltas.dropLast(1)
			val anchorYaw = referenceDeltas[references.indexOfFirst(::isWorldAnchor)]
			val disagreement = referenceDeltas.maxOf { abs(wrapRadians(it - anchorYaw)) }
			state.confidence = calculateConfidence(references.size, disagreement)
			if (disagreement > MAX_REFERENCE_DISAGREEMENT_RAD || state.confidence < MIN_CONFIDENCE) {
				freeze(state, AdaptiveDriftFreezeReason.REFERENCE_DISAGREEMENT)
				continue
			}

			// Unwrap the body deltas around the anchor before taking their median.
			val bodyYawOffsets = referenceDeltas.indices
				.filterNot { isWorldAnchor(references[it]) }
				.map { wrapRadians(referenceDeltas[it] - anchorYaw) }
				.sorted()
			val middle = bodyYawOffsets.size / 2
			val referenceYaw = anchorYaw + (bodyYawOffsets[(bodyYawOffsets.size - 1) / 2] + bodyYawOffsets[middle]) / 2f
			val residual = wrapRadians(yawDeltas.last() - referenceYaw)
			val globalCorrection = target.resetsHandler.globalDriftCorrectionRadians
			state.acceptedCorrectionRad?.let { target.resetsHandler.setAdaptiveYawCorrectionTarget(it - globalCorrection, dt) }
			state.reason = AdaptiveDriftFreezeReason.NONE
			val stableDurationMs = (nowNanos - state.stableSinceNanos) / 1_000_000L
			if (stableDurationMs < STABLE_START_MS) {
				state.mode = AdaptiveDriftMode.MONITORING
				continue
			}
			if (state.evidenceSinceNanos == 0L) {
				state.evidenceSinceNanos = nowNanos
				state.evidenceResidualRad = residual
				state.evidenceSampleNanos = target.latestRotationSampleNanos
				state.baselineCorrectionRad = (state.acceptedCorrectionRad
					?: (target.resetsHandler.adaptiveYawCorrectionRadians + globalCorrection))
			}
			val evidenceMs = (nowNanos - state.evidenceSinceNanos) / 1_000_000L
			state.mode = if (state.acceptedCorrectionRad == null) AdaptiveDriftMode.LEARNING else AdaptiveDriftMode.APPLIED
			if (evidenceMs >= EVIDENCE_WINDOW_MS) {
				if (target.latestRotationSampleNanos == state.evidenceSampleNanos) {
					freeze(state, AdaptiveDriftFreezeReason.PACKET_QUALITY)
					continue
				}
				val measuredYaw = wrapRadians(residual - state.evidenceResidualRad)
				if (!target.resetsHandler.learnDriftObservation(measuredYaw, evidenceMs, state.confidence)) {
					freeze(state, AdaptiveDriftFreezeReason.MOVING)
					continue
				}
				val correction = target.resetsHandler.boundedAdaptiveYawCorrection(state.baselineCorrectionRad - measuredYaw)
				state.acceptedCorrectionRad = correction
				target.resetsHandler.setAdaptiveYawCorrectionTarget(correction - globalCorrection, dt)
				state.acceptedObservations = target.config.totalDriftObservations
				state.baseline.putAll(rotations)
				state.stableSinceNanos = nowNanos
				state.evidenceSinceNanos = 0L
				state.mode = AdaptiveDriftMode.APPLIED
			}
			target.resetsHandler.flushAdaptiveConfigPersistence()
		}
	}

	@Synchronized
	fun statusFor(tracker: Tracker, nowNanos: Long = System.nanoTime()): AdaptiveDriftStatus {
		val state = states[tracker]
		val stableDuration = if (state == null || state.stableSinceNanos == 0L) {
			0L
		} else {
			(nowNanos - state.stableSinceNanos).coerceAtLeast(0L) / 1_000_000L
		}
		val learningEnabled = tracker.resetsHandler.canLearnAdaptiveDrift()
		val mode = if (learningEnabled) state?.mode ?: AdaptiveDriftMode.MONITORING else AdaptiveDriftMode.DISABLED
		return AdaptiveDriftStatus(
			mode = mode,
			confidence = state?.confidence ?: tracker.config.adaptiveDriftConfidence,
			stableDurationMs = stableDuration,
			learnedRateDegPerMin = tracker.config.learnedDriftRateDegPerMin,
			// Total live yaw correction: adaptive offset plus global reset-based compensation.
			appliedCorrectionDeg = tracker.resetsHandler.adaptiveYawCorrectionDegrees +
				tracker.resetsHandler.globalDriftCorrectionDegrees,
			acceptedObservations = max(state?.acceptedObservations ?: 0, tracker.config.totalDriftObservations),
			freezeReason = state?.reason ?: if (tracker.config.adaptiveDriftLearningPaused) {
				AdaptiveDriftFreezeReason.PAUSED
			} else {
				AdaptiveDriftFreezeReason.NONE
			},
		)
	}

	@Synchronized
	fun clear(tracker: Tracker) {
		states.remove(tracker)
	}

	private fun selectReferences(target: Tracker, trackers: List<Tracker>, nowNanos: Long): List<Tracker> = trackers
		.asSequence()
		.filter { it !== target }
		.filter { it.hasRotation && it.latestRotationSampleNanos != 0L && it.trackerPosition != null && it.status == TrackerStatus.OK }
		.filter { !it.isInternal && !it.isComputed && !it.needReset && !it.recovery.activeForSkeleton }
		.filter { !isWorldAnchor(it) || nowNanos - it.latestRotationSampleNanos in 0L..MAX_UPDATE_GAP_NANOS }
		.filter { referenceWeight(it) > 0f }
		.sortedByDescending(::referenceWeight)
		.take(6)
		.toList()

	private fun isWorldAnchor(tracker: Tracker): Boolean =
		!tracker.isImu() && tracker.hasPosition && (tracker.isHmd || tracker.trackerPosition == TrackerPosition.HEAD)

	private fun hasUsableRotation(rotation: Quaternion): Boolean {
		val normSquared = rotation.w * rotation.w + rotation.x * rotation.x +
			rotation.y * rotation.y + rotation.z * rotation.z
		return normSquared in 0.5f..1.5f
	}

	private fun resetObservationWindow(state: State) {
		state.baseline.clear()
		state.signature = emptyList()
		state.stableSinceNanos = 0L
		state.evidenceSinceNanos = 0L
		state.acceptedCorrectionRad = null
	}

	private fun freeze(state: State, reason: AdaptiveDriftFreezeReason) {
		state.mode = AdaptiveDriftMode.FROZEN
		state.reason = reason
		state.confidence = 0f
		resetObservationWindow(state)
	}

	private fun referenceWeight(tracker: Tracker): Float = when {
		isWorldAnchor(tracker) -> 4f
		tracker.trackerPosition in torsoPositions -> 3f
		tracker.trackerPosition?.isThigh() == true -> 1.75f
		tracker.trackerPosition == TrackerPosition.LEFT_LOWER_LEG ||
			tracker.trackerPosition == TrackerPosition.RIGHT_LOWER_LEG ||
			tracker.trackerPosition?.isFoot() == true -> 1f
		else -> 0f
	}

	private fun calculateConfidence(referenceCount: Int, disagreement: Float): Float {
		val geometry = (referenceCount / 3f).coerceIn(0f, 1f)
		val agreement = (1f - disagreement / MAX_REFERENCE_DISAGREEMENT_RAD).coerceIn(0f, 1f)
		return (0.55f + 0.25f * geometry + 0.20f * agreement).coerceIn(0f, 1f)
	}

	private fun wrapRadians(value: Float): Float {
		var wrapped = value
		while (wrapped > Math.PI.toFloat()) wrapped -= (Math.PI * 2.0).toFloat()
		while (wrapped < -Math.PI.toFloat()) wrapped += (Math.PI * 2.0).toFloat()
		return wrapped
	}
}
