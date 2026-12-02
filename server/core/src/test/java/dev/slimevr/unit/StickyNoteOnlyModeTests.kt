package dev.slimevr.unit

import com.illposed.osc.OSCMessageEvent
import com.illposed.osc.OSCMessageListener
import com.illposed.osc.messageselector.OSCPatternAddressMessageSelector
import com.illposed.osc.transport.OSCPortIn
import dev.slimevr.VRServer
import dev.slimevr.config.ConfigManager
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.TrackerPosition
import dev.slimevr.tracking.trackers.TrackerStatus
import io.github.axisangles.ktmath.Quaternion
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class StickyNoteOnlyModeTests {

	private fun freeUdpPort(): Int = DatagramSocket(0, InetAddress.getLoopbackAddress()).use { it.localPort }

	private fun newServer(portOut: Int, vrcOscEnabled: Boolean): VRServer {
		val configManager = ConfigManager("test-config.yml")
		configManager.loadConfig()
		configManager.vrConfig.vrcOSC.enabled = vrcOscEnabled
		configManager.vrConfig.vrcOSC.oscqueryEnabled = false
		configManager.vrConfig.vrcOSC.address = "127.0.0.1"
		configManager.vrConfig.vrcOSC.portOut = portOut
		configManager.vrConfig.vrcOSC.portIn = freeUdpPort()
		return VRServer(configManager = configManager)
	}

	@Test
	fun `chatbox still sends in Sticky note only mode with zero trackers and VRChat OSC trackers disabled`() {
		val portOut = freeUdpPort()
		val received = CopyOnWriteArrayList<String>()
		val chatboxLatch = CountDownLatch(1)
		val receiver = OSCPortIn(InetSocketAddress(InetAddress.getLoopbackAddress(), portOut))
		receiver.dispatcher.isAlwaysDispatchingImmediately = true
		receiver.dispatcher.addListener(
			OSCPatternAddressMessageSelector("//"),
			OSCMessageListener { event: OSCMessageEvent ->
				received.add(event.message.address)
				if (event.message.address == "/chatbox/input") {
					chatboxLatch.countDown()
				}
			},
		)
		receiver.startListening()

		val server = newServer(portOut, vrcOscEnabled = false)
		val handler = server.vrcOSCHandler
		try {
			server.configManager.vrConfig.questStandalone.chatboxEnabled = true
			server.configManager.vrConfig.questStandalone.chatboxOnlyMode = true
			handler.refreshSettings(false)

			handler.update()
			handler.sendChatboxMessage("Listening to music", playSound = false)

			assertTrue(chatboxLatch.await(2, TimeUnit.SECONDS), "Expected /chatbox/input to be delivered")
			assertTrue(received.contains("/chatbox/input"))
			assertTrue(received.none { it.startsWith("/tracking/trackers/") }, "No tracker OSC should be sent: $received")
		} finally {
			handler.closeOscSender()
			handler.closeOscReceiver()
			receiver.close()
		}
	}

	@Test
	fun `Sticky note only suppresses tracker OSC, yawAlign, battery trigger, and recovery chatbox notices`() {
		val portOut = freeUdpPort()
		val received = CopyOnWriteArrayList<String>()
		val yawLatch = CountDownLatch(1)
		val receiver = OSCPortIn(InetSocketAddress(InetAddress.getLoopbackAddress(), portOut))
		receiver.dispatcher.isAlwaysDispatchingImmediately = true
		receiver.dispatcher.addListener(
			OSCPatternAddressMessageSelector("//"),
			OSCMessageListener { event: OSCMessageEvent ->
				received.add(event.message.address)
				if (event.message.address == "/tracking/trackers/head/rotation") {
					yawLatch.countDown()
				}
			},
		)
		receiver.startListening()

		val server = newServer(portOut, vrcOscEnabled = true)
		val handler = server.vrcOSCHandler
		try {
			server.configManager.vrConfig.questStandalone.chatboxEnabled = true
			server.configManager.vrConfig.questStandalone.chatboxOnlyMode = true
			server.configManager.vrConfig.resetsConfig.recoveryChatboxNotifications = true
			handler.refreshSettings(false)

			val dummyTracker = Tracker(
				device = null,
				id = 1,
				name = "Waist",
				displayName = "Waist",
				trackerPosition = TrackerPosition.WAIST,
				hasRotation = true,
			).apply {
				status = TrackerStatus.OK
			}

			handler.update()
			handler.yawAlign(Quaternion.IDENTITY)
			handler.triggerChatboxUpdate(force = true)
			handler.sendTrackerRecoveryNotification(dummyTracker, recovered = false)

			Thread.sleep(150)
			assertEquals(emptyList<String>(), received, "Expected zero tracker/recovery OSC messages in Sticky note only mode")

			// Switching back out of Sticky note only re-enables yawAlign over the same transport
			server.configManager.vrConfig.questStandalone.chatboxOnlyMode = false
			handler.yawAlign(Quaternion.IDENTITY)
			assertTrue(yawLatch.await(2, TimeUnit.SECONDS), "Expected /tracking/trackers/head/rotation once Sticky note only is off")
		} finally {
			handler.closeOscSender()
			handler.closeOscReceiver()
			receiver.close()
		}
	}
}
