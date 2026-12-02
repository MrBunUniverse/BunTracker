package dev.slimevr.protocol.rpc.settings

import com.google.flatbuffers.FlatBufferBuilder
import dev.slimevr.bridge.ISteamVRBridge
import dev.slimevr.config.ArmsResetModes
import dev.slimevr.config.DriftCompensationConfig
import dev.slimevr.config.ResetsConfig
import dev.slimevr.filtering.TrackerFilters
import dev.slimevr.protocol.GenericConnection
import dev.slimevr.protocol.ProtocolAPI
import dev.slimevr.protocol.rpc.RPCHandler
import dev.slimevr.tracking.processor.config.SkeletonConfigToggles
import dev.slimevr.tracking.processor.config.SkeletonConfigValues
import dev.slimevr.tracking.trackers.TrackerPosition
import dev.slimevr.tracking.trackers.TrackerRole
import io.eiren.util.logging.LogManager
import solarxr_protocol.rpc.ChangeSettingsRequest
import solarxr_protocol.rpc.ResetsSettings
import solarxr_protocol.rpc.RpcMessage
import solarxr_protocol.rpc.RpcMessageHeader
import solarxr_protocol.rpc.SettingsResponse
import kotlin.math.*

class RPCSettingsHandler(var rpcHandler: RPCHandler, var api: ProtocolAPI) {
	init {
		rpcHandler.registerPacketListener(RpcMessage.SettingsRequest, ::onSettingsRequest)
		rpcHandler.registerPacketListener(RpcMessage.ChangeSettingsRequest, ::onChangeSettingsRequest)
		rpcHandler.registerPacketListener(RpcMessage.SettingsResetRequest, ::onSettingsResetRequest)
	}

	fun onSettingsRequest(conn: GenericConnection, messageHeader: RpcMessageHeader?) {
		rpcHandler.sendSettingsChangedResponse(conn, messageHeader)
	}

	fun onChangeSettingsRequest(conn: GenericConnection?, messageHeader: RpcMessageHeader) {
		val req = messageHeader
			.message(ChangeSettingsRequest()) as? ChangeSettingsRequest ?: return

		val isPureChatbox = req.steamVrTrackers() == null &&
			req.filtering() == null &&
			req.driftCompensation() == null &&
			req.oscRouter() == null &&
			req.vrcOsc() == null &&
			req.vmcOsc() == null &&
			req.autoBoneSettings() == null &&
			req.resetsSettings() == null &&
			req.stayAligned() == null &&
			req.hidSettings() == null &&
			req.velocitySettings() == null &&
			req.modelSettings()?.let { ms ->
				ms.toggles() == null &&
					ms.legTweaks() == null &&
					ms.ratios() == null &&
					ms.skeletonHeight()?.let { sh ->
						sh.chatboxMessage() != null || sh.hasChatboxTrigger() || sh.hasChatboxOnly()
					} == true
			} == true

		if (req.steamVrTrackers() != null) {
			val bridge = api.server.getVRBridge {
				it is ISteamVRBridge
			} as? ISteamVRBridge

			if (bridge != null) {
				bridge.changeShareSettings(TrackerRole.WAIST, req.steamVrTrackers().waist())
				bridge.changeShareSettings(TrackerRole.CHEST, req.steamVrTrackers().chest())
				bridge.changeShareSettings(TrackerRole.LEFT_FOOT, req.steamVrTrackers().leftFoot())
				bridge.changeShareSettings(TrackerRole.RIGHT_FOOT, req.steamVrTrackers().rightFoot())
				bridge.changeShareSettings(TrackerRole.LEFT_KNEE, req.steamVrTrackers().leftKnee())
				bridge.changeShareSettings(TrackerRole.RIGHT_KNEE, req.steamVrTrackers().rightKnee())
				bridge.changeShareSettings(TrackerRole.LEFT_ELBOW, req.steamVrTrackers().leftElbow())
				bridge.changeShareSettings(TrackerRole.RIGHT_ELBOW, req.steamVrTrackers().rightElbow())
				bridge.changeShareSettings(TrackerRole.LEFT_HAND, req.steamVrTrackers().leftHand())
				bridge.changeShareSettings(TrackerRole.RIGHT_HAND, req.steamVrTrackers().rightHand())
				bridge.setAutomaticSharedTrackers(req.steamVrTrackers().automaticTrackerToggle())
				sendSteamVRUpdatedSettings(api, rpcHandler)
			}
		}

		if (req.filtering() != null) {
			val type = TrackerFilters.fromId(req.filtering().type())
			if (type != null) {
				val filtersConfig = api.server.configManager
					.vrConfig
					.filters
				filtersConfig.type = type.configKey
				filtersConfig.amount = req.filtering().amount()
				filtersConfig.updateTrackersFilters()
			}
		}

		req.driftCompensation()?.let { drift ->
			if (!DriftCompensationConfig.isValid(drift.amount(), drift.maxResets())) {
				LogManager.warning("[RPCSettings] Ignoring invalid drift compensation settings: amount=${drift.amount()}, maxResets=${drift.maxResets()}")
				return@let
			}
			val driftCompensationConfig = api.server.configManager
				.vrConfig
				.driftCompensation
			val turnedOn = drift.enabled() && !driftCompensationConfig.enabled
			driftCompensationConfig.enabled = drift.enabled()
			driftCompensationConfig.prediction = drift.prediction()
			driftCompensationConfig.amount = drift.amount()
			driftCompensationConfig.maxResets = drift.maxResets()
			// Reset handlers' drift state belongs to the tracking thread.
			api.server.queueTask {
				// Turning the feature on opts all trackers in; per-tracker toggles stay an opt-out.
				if (turnedOn) driftCompensationConfig.enableForAllTrackers()
				driftCompensationConfig.updateTrackersDriftCompensation()
				if (turnedOn) api.server.configManager.saveConfig()
			}
		}

		if (req.oscRouter() != null) {
			val oscRouterConfig = api.server.configManager
				.vrConfig
				.oscRouter
			val oscRouter = api.server.oSCRouter
			val osc = req.oscRouter().oscSettings()
			if (osc != null) {
				oscRouterConfig.enabled = osc.enabled()
				oscRouterConfig.portIn = osc.portIn()
				oscRouterConfig.portOut = osc.portOut()
				oscRouterConfig.address = osc.address()
			}

			oscRouter.refreshSettings(true)
		}

		if (req.vrcOsc() != null) {
			val vrcOSCConfig = api.server.configManager
				.vrConfig
				.vrcOSC
			val vrcOscHandler = api.server.vrcOSCHandler
			val osc = req.vrcOsc().oscSettings()
			val trackers = req.vrcOsc().trackers()

			if (osc != null) {
				vrcOSCConfig.enabled = osc.enabled()
				if (osc.portIn() > 0) vrcOSCConfig.portIn = osc.portIn()
				if (osc.portOut() > 0) vrcOSCConfig.portOut = osc.portOut()
				if (osc.address() != null && osc.address().isNotBlank()) vrcOSCConfig.address = osc.address()
			}
			if (trackers != null) {
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.HEAD, trackers.head())
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.CHEST, trackers.chest())
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.WAIST, trackers.waist())
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.LEFT_KNEE, trackers.knees())
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.RIGHT_KNEE, trackers.knees())
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.LEFT_FOOT, trackers.feet())
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.RIGHT_FOOT, trackers.feet())
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.LEFT_ELBOW, trackers.elbows())
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.RIGHT_ELBOW, trackers.elbows())
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.LEFT_HAND, trackers.hands())
				vrcOSCConfig.setOSCTrackerRole(TrackerRole.RIGHT_HAND, trackers.hands())
			}
			vrcOSCConfig.oscqueryEnabled = req.vrcOsc().oscqueryEnabled()

			vrcOscHandler.refreshSettings(true)
		}

		if (req.vmcOsc() != null) {
			val vmcConfig = api.server.configManager
				.vrConfig
				.vmc
			val osc = req.vmcOsc().oscSettings()

			if (osc != null) {
				vmcConfig.enabled = osc.enabled()
				vmcConfig.portIn = osc.portIn()
				vmcConfig.portOut = osc.portOut()
				vmcConfig.address = osc.address()
			}
			vmcConfig.anchorHip = req.vmcOsc().anchorHip()
			vmcConfig.mirrorTracking = req.vmcOsc().mirrorTracking()
		}

		if (req.vrm() != null) {
			val vmcConfig = api.server.configManager
				.vrConfig
				.vmc
			if (req.vrm().vrmJson() != null) {
				vmcConfig.vrmJson = req.vrm().vrmJson().ifEmpty { null }
			}
		}

		if (req.vmcOsc() != null || req.vrm() != null) {
			val vmcHandler = api.server.vMCHandler
			vmcHandler.refreshSettings(true)
		}

		if (req.tapDetectionSettings() != null) {
			val tapDetectionConfig = api.server.configManager
				.vrConfig
				.tapDetection
			val tapDetectionSettings = req.tapDetectionSettings()

			if (tapDetectionSettings != null) {
				// enable/disable tap detection
				tapDetectionConfig.yawResetEnabled = tapDetectionSettings.yawResetEnabled()
				tapDetectionConfig.fullResetEnabled = tapDetectionSettings.fullResetEnabled()
				tapDetectionConfig
					.mountingResetEnabled = tapDetectionSettings.mountingResetEnabled()
				tapDetectionConfig.setupMode = tapDetectionSettings.setupMode()

				tapDetectionConfig.yawResetTracker = TrackerPosition.getByBodyPart(tapDetectionSettings.yawResetTracker()) ?: TrackerPosition.CHEST
				tapDetectionConfig.fullResetTracker = TrackerPosition.getByBodyPart(tapDetectionSettings.fullResetTracker()) ?: TrackerPosition.LEFT_UPPER_LEG
				tapDetectionConfig.mountingResetTracker = TrackerPosition.getByBodyPart(tapDetectionSettings.mountingResetTracker()) ?: TrackerPosition.RIGHT_UPPER_LEG

				// set number of trackers that can have high accel before taps
				// are rejected
				if (tapDetectionSettings.hasNumberTrackersOverThreshold()) {
					tapDetectionConfig
						.numberTrackersOverThreshold = tapDetectionSettings.numberTrackersOverThreshold()
				}

				// set tap detection delays
				if (tapDetectionSettings.hasYawResetDelay()) {
					tapDetectionConfig.yawResetDelay = tapDetectionSettings.yawResetDelay()
				}
				if (tapDetectionSettings.hasFullResetDelay()) {
					tapDetectionConfig.fullResetDelay = tapDetectionSettings.fullResetDelay()
				}
				if (tapDetectionSettings.hasMountingResetDelay()) {
					tapDetectionConfig
						.mountingResetDelay = tapDetectionSettings.mountingResetDelay()
				}

				// set the number of taps required for each action
				if (tapDetectionSettings.hasYawResetTaps()) {
					tapDetectionConfig
						.yawResetTaps = tapDetectionSettings.yawResetTaps()
				}
				if (tapDetectionSettings.hasFullResetTaps()) {
					tapDetectionConfig
						.fullResetTaps = tapDetectionSettings.fullResetTaps()
				}
				if (tapDetectionSettings.hasMountingResetTaps()) {
					tapDetectionConfig
						.mountingResetTaps = tapDetectionSettings.mountingResetTaps()
				}

				api.server.humanPoseManager.updateTapDetectionConfig()
			}
		}

		val modelSettings = req.modelSettings()
		if (modelSettings != null) {
			val hpm = api.server.humanPoseManager
			val legTweaksConfig = api.server.configManager.vrConfig.legTweaks
			val toggles = modelSettings.toggles()
			val ratios = modelSettings.ratios()
			val legTweaks = modelSettings.legTweaks()

			if (toggles != null) {
				// Note: toggles.has____ returns the same as toggles._____ this
				// seems like a bug
				hpm.setToggle(SkeletonConfigToggles.EXTENDED_SPINE_MODEL, toggles.extendedSpine())
				hpm
					.setToggle(
						SkeletonConfigToggles.EXTENDED_PELVIS_MODEL,
						toggles.extendedPelvis(),
					)
				hpm.setToggle(SkeletonConfigToggles.EXTENDED_KNEE_MODEL, toggles.extendedKnee())
				hpm
					.setToggle(
						SkeletonConfigToggles.FORCE_ARMS_FROM_HMD,
						toggles.forceArmsFromHmd(),
					)
				hpm.setToggle(SkeletonConfigToggles.EXTENDED_SPINE_MODEL, toggles.extendedSpine())
				hpm
					.setToggle(
						SkeletonConfigToggles.EXTENDED_PELVIS_MODEL,
						toggles.extendedPelvis(),
					)
				hpm.setToggle(SkeletonConfigToggles.EXTENDED_KNEE_MODEL, toggles.extendedKnee())
				hpm
					.setToggle(
						SkeletonConfigToggles.FORCE_ARMS_FROM_HMD,
						toggles.forceArmsFromHmd(),
					)
				hpm.setToggle(SkeletonConfigToggles.FLOOR_CLIP, toggles.floorClip())
				hpm
					.setToggle(
						SkeletonConfigToggles.SKATING_CORRECTION,
						toggles.skatingCorrection(),
					)
				hpm.setToggle(SkeletonConfigToggles.TOE_SNAP, toggles.toeSnap())
				hpm.setToggle(SkeletonConfigToggles.FOOT_PLANT, toggles.footPlant())
				hpm.setToggle(SkeletonConfigToggles.SELF_LOCALIZATION, toggles.selfLocalization())
				hpm.setToggle(SkeletonConfigToggles.USE_POSITION, toggles.usePosition())
				hpm.setToggle(SkeletonConfigToggles.ENFORCE_CONSTRAINTS, toggles.enforceConstraints())
				hpm.setToggle(SkeletonConfigToggles.CORRECT_CONSTRAINTS, toggles.correctConstraints())
			}

			if (ratios != null) {
				if (ratios.hasImputeWaistFromChestHip()) {
					hpm
						.setValue(
							SkeletonConfigValues.WAIST_FROM_CHEST_HIP_AVERAGING,
							max(0f, ratios.imputeWaistFromChestHip()),
						)
				}
				if (ratios.hasImputeWaistFromChestLegs()) {
					hpm
						.setValue(
							SkeletonConfigValues.WAIST_FROM_CHEST_LEGS_AVERAGING,
							max(0f, ratios.imputeWaistFromChestLegs()),
						)
				}
				if (ratios.hasImputeHipFromChestLegs()) {
					hpm
						.setValue(
							SkeletonConfigValues.HIP_FROM_CHEST_LEGS_AVERAGING,
							max(0f, ratios.imputeHipFromChestLegs()),
						)
				}
				if (ratios.hasImputeHipFromWaistLegs()) {
					hpm
						.setValue(
							SkeletonConfigValues.HIP_FROM_WAIST_LEGS_AVERAGING,
							max(0f, ratios.imputeHipFromWaistLegs()),
						)
				}
				if (ratios.hasInterpHipLegs()) {
					hpm
						.setValue(
							SkeletonConfigValues.HIP_LEGS_AVERAGING,
							max(0f, ratios.interpHipLegs()),
						)
				}
				if (ratios.hasInterpKneeTrackerAnkle()) {
					hpm
						.setValue(
							SkeletonConfigValues.KNEE_TRACKER_ANKLE_AVERAGING,
							max(0f, ratios.interpKneeTrackerAnkle()),
						)
				}
				if (ratios.hasInterpKneeAnkle()) {
					hpm
						.setValue(
							SkeletonConfigValues.KNEE_ANKLE_AVERAGING,
							max(0f, ratios.interpKneeAnkle()),
						)
				}
			}

			if (legTweaks != null) {
				if (legTweaks.hasCorrectionStrength()) {
					legTweaksConfig.correctionStrength = legTweaks.correctionStrength()
				}
				api.server.humanPoseManager.updateLegTweaksConfig()
			}

			modelSettings.skeletonHeight()?.let {
				// Quest panel sends hmdHeight=0 with floorHeight as the VRChat elevation; only real height messages touch the skeleton floor (userHeight = hmd - floor).
				if (it.hmdHeight() > 0) {
					api.server.configManager.vrConfig.skeleton.hmdHeight = it.hmdHeight()
					api.server.configManager.vrConfig.skeleton.floorHeight = it.floorHeight()
				}
				api.server.configManager.vrConfig.questStandalone.floorHeight = it.floorHeight()
				if (it.hasOscRate() && it.oscRate() > 0) {
					api.server.configManager.vrConfig.questStandalone.oscRate = it.oscRate()
				}
				var chatboxModeChanged = false
				if (it.hasChatboxEnabled()) {
					if (api.server.configManager.vrConfig.questStandalone.chatboxEnabled != it.chatboxEnabled()) {
						chatboxModeChanged = true
					}
					api.server.configManager.vrConfig.questStandalone.chatboxEnabled = it.chatboxEnabled()
				}
				if (it.hasChatboxOnly()) {
					if (api.server.configManager.vrConfig.questStandalone.chatboxOnlyMode != it.chatboxOnly()) {
						chatboxModeChanged = true
					}
					api.server.configManager.vrConfig.questStandalone.chatboxOnlyMode = it.chatboxOnly()
				}
				if (chatboxModeChanged) {
					api.server.vrcOSCHandler.refreshSettings(false)
				}
				if (it.hasChatboxTrigger() && it.chatboxTrigger()) {
					api.server.vrcOSCHandler.triggerChatboxUpdate(force = true)
				}
				if (!it.chatboxMessage().isNullOrBlank()) {
					api.server.vrcOSCHandler.sendChatboxMessage(it.chatboxMessage(), playSound = false)
				}
			}

			if (!isPureChatbox) {
				hpm.saveConfig()
			}
		}

		val autoBoneSettings = req.autoBoneSettings()
		if (autoBoneSettings != null) {
			val autoBoneConfig = api.server.configManager
				.vrConfig
				.autoBone

			readAutoBoneSettings(autoBoneSettings, autoBoneConfig)
		}

		if (req.resetsSettings() != null) {
			val resetsConfig = api.server.configManager
				.vrConfig
				.resetsConfig
			val mode = ArmsResetModes
				.fromId(max(req.resetsSettings().armsMountingResetMode(), 0))
			if (mode != null) {
				resetsConfig.mode = mode
			}
			resetsConfig.resetMountingFeet = req.resetsSettings().resetMountingFeet()
			resetsConfig.saveMountingReset = req.resetsSettings().saveMountingReset()
			resetsConfig.yawResetSmoothTime = req.resetsSettings().yawResetSmoothTime()
			resetsConfig.resetHmdPitch = req.resetsSettings().resetHmdPitch()
			applyRecoverySettings(req.resetsSettings(), resetsConfig)
			resetsConfig.updateTrackersResetsSettings()
		}

		if (req.stayAligned() != null) {
			val config = api.server.configManager.vrConfig.stayAlignedConfig
			val requestConfig = req.stayAligned()
			config.enabled = requestConfig.enabled()
			config.adaptiveKinetic = requestConfig.extraYawCorrection()
			config.hideYawCorrection = requestConfig.hideYawCorrection()
			config.standingRelaxedPose.enabled = requestConfig.standingEnabled()
			config.standingRelaxedPose.upperLegAngleInDeg = requestConfig.standingUpperLegAngle()
			config.standingRelaxedPose.lowerLegAngleInDeg = requestConfig.standingLowerLegAngle()
			config.standingRelaxedPose.footAngleInDeg = requestConfig.standingFootAngle()
			config.sittingRelaxedPose.enabled = requestConfig.sittingEnabled()
			config.sittingRelaxedPose.upperLegAngleInDeg = requestConfig.sittingUpperLegAngle()
			config.sittingRelaxedPose.lowerLegAngleInDeg = requestConfig.sittingLowerLegAngle()
			config.sittingRelaxedPose.footAngleInDeg = requestConfig.sittingFootAngle()
			config.flatRelaxedPose.enabled = requestConfig.flatEnabled()
			config.flatRelaxedPose.upperLegAngleInDeg = requestConfig.flatUpperLegAngle()
			config.flatRelaxedPose.lowerLegAngleInDeg = requestConfig.flatLowerLegAngle()
			config.flatRelaxedPose.footAngleInDeg = requestConfig.flatFootAngle()
		}

		if (req.hidSettings() != null) {
			val config = api.server.configManager.vrConfig.hidConfig
			val requestConfig = req.hidSettings()
			config.trackersOverHID = requestConfig.trackersOverHid()
		}

		if (req.velocitySettings() != null) {
			val velocityConfig = api.server.configManager.vrConfig.velocityConfig
			velocityConfig.sendDerivedVelocity = req.velocitySettings().sendDerivedVelocity()
			velocityConfig.updateTrackersVelocitySettings()
		}

		if (!isPureChatbox) {
			api.server.configManager.saveConfig()
		}
	}

	fun onSettingsResetRequest(conn: GenericConnection, messageHeader: RpcMessageHeader?) {
		api.server.configManager.resetConfig()
	}

	companion object {
		fun sendSteamVRUpdatedSettings(api: ProtocolAPI, rpcHandler: RPCHandler) {
			val fbb = FlatBufferBuilder(32)
			val bridge = api.server.getVRBridge {
				it is ISteamVRBridge
			} as? ISteamVRBridge ?: return

			val settings = SettingsResponse
				.createSettingsResponse(
					fbb,
					createSteamVRSettings(fbb, bridge), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
				)
			val outbound =
				rpcHandler.createRPCMessage(fbb, RpcMessage.SettingsResponse, settings)
			fbb.finish(outbound)
			api.apiServers.forEach { apiServer ->
				apiServer.apiConnections.forEach { it.send(fbb.dataBuffer()) }
			}
		}
	}
}

internal fun applyRecoverySettings(settings: ResetsSettings, config: ResetsConfig) {
	if (!settings.recoverySettingsPresent()) return
	config.deadTrackerRecoveryEnabled = settings.deadTrackerRecoveryEnabled()
	config.recoveryChatboxNotifications = settings.recoveryChatboxNotifications()
}
