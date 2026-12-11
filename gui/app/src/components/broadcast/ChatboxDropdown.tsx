import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  FormEvent,
} from 'react';
import { Localized } from '@fluent/react';
import {
  RpcMessage,
  ChangeSettingsRequestT,
  SettingsRequestT,
  SettingsResponseT,
  VRCOSCSettingsT,
  OSCSettingsT,
  TrackerStatus as TrackerStatusEnum,
  BodyPart,
} from 'solarxr-protocol';
import { useConfig } from '@/hooks/config';
import { useWebsocketAPI } from '@/hooks/websocket-api';
import classNames from 'classnames';
import { useAtomValue, useSetAtom } from 'jotai';
import { selectAtom } from 'jotai/utils';
import { isEqual } from '@react-hookz/deep-equal';
import { flatTrackersAtom } from '@/store/app-store';
import { DEMO_TRACKERS_SET } from '@/store/demo-trackers';
import { buildChatboxMessage } from '@/utils/broadcast-mode';
import { useElectron } from '@/hooks/electron';
import {
  BROADCAST_MODE_OPTIONS,
  STICKY_ONLY_HINT,
  STICKY_ONLY_TIMEOUT_NOTE,
  chatboxMessageAtom,
  chatboxSendNowAtom,
  useChatboxSettingsStatus,
  useOperatingMode,
} from '@/hooks/operating-mode';
import { StatusBarTile } from '@/components/shell/StatusBarTile';
import { useTopBarPopover } from '@/hooks/top-bar-popover';
import {
  barPopover,
  barRoot,
  barTrigger,
  useStatusBarMode,
} from '@/components/shell/status-bar-mode';
import { useFakeBpm } from '@/hooks/fake-bpm';
import { IconButton } from '@/components/commons/IconButton';
import { SegmentedControl } from '@/components/commons/SegmentedControl';
import { SettingGroup, SettingRow } from '@/components/commons/SettingRow';
import { StatusDot } from '@/components/commons/StatusDot';
import { Toggle } from '@/components/commons/Toggle';
import './ChatboxDropdown.scss';
import {
  HEART_STYLES,
  MUSIC_STYLES,
  useHeartStyle,
  useMusicStyle,
} from './chatbox-styles';

const textInput =
  'h-8 min-w-0 rounded-[8px] border border-[var(--material-border-subtle)] bg-background-10/[0.06] px-2.5 text-ui-xs text-background-10 placeholder-background-30 focus:border-accent-background-20 focus:outline-none';
// The 8px padding and 24px line height selects get elsewhere left 14px for the text in a 32px box and cut it in half.
const selectClass = `${textInput} w-[13rem] max-w-full !py-0 !leading-[1.3] cursor-pointer truncate`;
const primaryButton =
  'inline-flex h-8 cursor-pointer select-none items-center justify-center rounded-[8px] bg-accent-background-20 px-3.5 text-ui-xs font-medium text-white transition-colors hover:bg-accent-background-40 active:scale-[0.98]';
const ghostButton =
  'inline-flex h-8 cursor-pointer select-none items-center justify-center rounded-[8px] px-2.5 text-ui-xs font-medium text-background-20 transition-colors hover:bg-background-10/[0.08] hover:text-background-10';

const ZONE_STYLE = {
  resting: { label: 'Resting', className: 'text-status-success' },
  normal: { label: 'Normal', className: 'text-background-20' },
  elevated: { label: 'Elevated', className: 'text-status-warning' },
  cardio: { label: 'Cardio', className: 'text-status-critical' },
} as const;

function broadcastModeBadge(
  mode: 'full_body' | 'full_body_sticky' | 'sticky_only'
): string {
  switch (mode) {
    case 'full_body':
      return 'Full body';
    case 'full_body_sticky':
      return 'Full body + Sticky';
    case 'sticky_only':
      return 'Sticky only';
  }
}

/** The big number with a heart beating at that rate, and the last five minutes as a line. */
function HeartReadout({
  bpm,
  zone,
  label,
  history,
}: {
  bpm: number | null;
  zone: keyof typeof ZONE_STYLE;
  label: string;
  history: number[];
}) {
  const points = history.length > 1 ? history : null;
  const lo = points ? Math.min(...points) - 3 : 0;
  const hi = points ? Math.max(...points) + 3 : 1;
  return (
    <div className="chatbox-widget flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <svg
            viewBox="0 0 24 24"
            className={classNames(
              'h-6 w-6 shrink-0 fill-status-critical',
              bpm !== null ? 'animate-pulse' : 'opacity-30'
            )}
            style={bpm ? { animationDuration: `${60 / bpm}s` } : undefined}
            aria-hidden="true"
          >
            <path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.6 1.2 5.4 3.3 1.8-2.1 3.3-3.3 5.4-3.3 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z" />
          </svg>
          <span className="tnum text-3xl font-semibold leading-none text-background-10">
            {bpm ?? '—'}
          </span>
          <span className="text-ui-2xs text-background-30">BPM</span>
        </div>
        <div className="flex flex-col items-end gap-0.5 text-ui-2xs">
          {bpm !== null && (
            <span
              className={classNames('font-medium', ZONE_STYLE[zone].className)}
            >
              {ZONE_STYLE[zone].label}
            </span>
          )}
          <span className="text-background-30">{label}</span>
        </div>
      </div>
      <svg
        viewBox="0 0 100 24"
        preserveAspectRatio="none"
        className="h-8 w-full"
        role="img"
        aria-label={
          points
            ? `Last ${points.length * 5} seconds, ${points[0]} to ${points[points.length - 1]} BPM`
            : 'No history yet'
        }
      >
        {points ? (
          <polyline
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            className="text-status-critical/70"
            points={points
              .map(
                (v, i) =>
                  `${(i / (points.length - 1)) * 100},${24 - ((v - lo) / (hi - lo)) * 24}`
              )
              .join(' ')}
          />
        ) : (
          <line
            x1="0"
            y1="12"
            x2="100"
            y2="12"
            stroke="currentColor"
            strokeDasharray="2 3"
            vectorEffect="non-scaling-stroke"
            className="text-background-10/20"
          />
        )}
      </svg>
    </div>
  );
}

function GearGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

function getShortTrackerName(
  name: string | Uint8Array,
  bodyPart?: BodyPart,
  compact = false
): string {
  if (bodyPart != null) {
    switch (bodyPart) {
      case BodyPart.HEAD:
        return 'HMD';
      case BodyPart.NECK:
        return compact ? 'N' : 'Neck';
      case BodyPart.CHEST:
        return compact ? 'Ch' : 'Chest';
      case BodyPart.WAIST:
      case BodyPart.HIP:
        return compact ? 'W' : 'Waist';
      case BodyPart.LEFT_UPPER_LEG:
        return compact ? 'LTh' : 'L-Thigh';
      case BodyPart.RIGHT_UPPER_LEG:
        return compact ? 'RTh' : 'R-Thigh';
      case BodyPart.LEFT_LOWER_LEG:
        return compact ? 'LK' : 'L-Knee';
      case BodyPart.RIGHT_LOWER_LEG:
        return compact ? 'RK' : 'R-Knee';
      case BodyPart.LEFT_FOOT:
        return compact ? 'LF' : 'L-Foot';
      case BodyPart.RIGHT_FOOT:
        return compact ? 'RF' : 'R-Foot';
      case BodyPart.LEFT_LOWER_ARM:
        return compact ? 'LA' : 'L-Arm';
      case BodyPart.RIGHT_LOWER_ARM:
        return compact ? 'RA' : 'R-Arm';
      case BodyPart.LEFT_UPPER_ARM:
        return compact ? 'LS' : 'L-Shldr';
      case BodyPart.RIGHT_UPPER_ARM:
        return compact ? 'RS' : 'R-Shldr';
      case BodyPart.LEFT_HAND:
        return compact ? 'LH' : 'L-Hand';
      case BodyPart.RIGHT_HAND:
        return compact ? 'RH' : 'R-Hand';
    }
  }
  const str = typeof name === 'string' ? name : name.toString();
  const clean = str
    .replace(/\s*Tracker\s*/gi, '')
    .replace(/\s*\/\s*Hip/gi, '')
    .replace(/\s*\(Dead\)/gi, '')
    .replace(/\s*\(Offline\)/gi, '')
    .trim();
  if (compact && clean.length > 5) {
    return clean.slice(0, 4);
  }
  return clean || 'Trk';
}

type ChatboxTab = 'pinned' | 'music' | 'bpm';

const chatboxTabs: ChatboxTab[] = ['pinned', 'music', 'bpm'];
const CHATBOX_PANEL_EXIT_MS = 240;

// Per-tracker battery lines for the chatbox. Selected with deep equality, so the panel does not
// re-render on every tracker data update.
const trackerSummariesAtom = selectAtom(
  flatTrackersAtom,
  (flatTrackers) => ({
    // The sample trackers shown in demo mode must never be announced to other players.
    demo: flatTrackers === DEMO_TRACKERS_SET,
    // Only hardware (IMU) trackers, like the server's own battery message: VMC and other
    // virtual inputs have no battery and only showed up as "VMC#12:Active".
    trackers: flatTrackers
      .filter(({ tracker }) => tracker.info?.isImu)
      .map(({ tracker, device }) => {
        const isConnected =
          tracker.status === TrackerStatusEnum.OK ||
          tracker.status === TrackerStatusEnum.BUSY;
        const batteryPct = device?.hardwareStatus?.batteryPctEstimate;
        const batteryVoltage = device?.hardwareStatus?.batteryVoltage;

        let displayBattery = '—';
        if (!isConnected) {
          displayBattery = 'Offline';
        } else if (batteryPct != null) {
          displayBattery = `${Math.round(batteryPct)}%`;
        } else if (batteryVoltage != null && batteryVoltage > 0) {
          displayBattery = `${batteryVoltage.toFixed(1)}V`;
        } else {
          displayBattery = 'Active';
        }

        return {
          id: tracker.trackerId?.trackerNum ?? 0,
          name:
            tracker.info?.customName?.toString() ||
            tracker.info?.displayName?.toString() ||
            'Tracker',
          bodyPart: tracker.info?.bodyPart,
          isConnected,
          batteryPct,
          displayBattery,
        };
      }),
  }),
  isEqual
);

/**
 * Broadcast control. `side` is a sidebar row (`collapsed` shows the icon
 * only); `top` is a compact pill for the top bar, next to the status cluster.
 */
export function ChatboxDropdown({
  collapsed = false,
  variant = 'side',
}: {
  collapsed?: boolean;
  variant?: 'side' | 'top';
}) {
  const isTop = variant === 'top';
  const bar = useStatusBarMode();
  const [isOpen, setIsOpen] = useState(false);
  const [isPanelMounted, setIsPanelMounted] = useState(false);
  const panelExitTimerRef = useRef<number | null>(null);
  const [view, setView] = useState<'main' | 'settings'>('main');
  const [activeTab, setActiveTab] = useState<ChatboxTab>('pinned');
  const [message, setMessage] = useState('');
  const [musicStyle, setMusicStyle] = useMusicStyle();
  const [heartStyle, setHeartStyle] = useHeartStyle();
  const [sentMessageFeedback, setSentMessageFeedback] = useState(false);
  const fakeBpm = useFakeBpm();
  const [appleMusicInfo, setAppleMusicInfo] = useState<{
    running: boolean;
    playing: boolean;
    track?: string;
    artist?: string;
    album?: string;
    pos?: number;
    dur?: number;
    formatted?: string;
  }>({ running: false, playing: false });

  const dropdownRef = useRef<HTMLDivElement>(null);
  const topPopover = useTopBarPopover(
    dropdownRef,
    isTop && isPanelMounted,
    440
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const electron = useElectron();
  const { config } = useConfig();
  const { sendRPCPacket, useRPCPacket } = useWebsocketAPI();

  const [targetIp, setTargetIp] = useState<string>('');
  const [isEditingIp, setIsEditingIp] = useState(false);
  const [inputIpValue, setInputIpValue] = useState('');

  useEffect(() => {
    sendRPCPacket(RpcMessage.SettingsRequest, new SettingsRequestT());
  }, []);

  useRPCPacket(RpcMessage.SettingsResponse, (settings: SettingsResponseT) => {
    if (settings.vrcOsc?.oscSettings?.address) {
      setTargetIp(settings.vrcOsc.oscSettings.address.toString());
    }
  });

  const saveTargetIp = (newIp: string) => {
    const trimmed = newIp.trim();
    if (trimmed && trimmed !== targetIp) {
      setTargetIp(trimmed);
      const settings = new ChangeSettingsRequestT();
      const vrcOsc = new VRCOSCSettingsT();
      const oscSettings = new OSCSettingsT();
      oscSettings.enabled = true;
      oscSettings.address = trimmed;
      oscSettings.portOut = 9000;
      oscSettings.portIn = 9001;
      vrcOsc.oscSettings = oscSettings;
      vrcOsc.oscqueryEnabled = true;
      settings.vrcOsc = vrcOsc;
      sendRPCPacket(RpcMessage.ChangeSettingsRequest, settings);
    }
    setIsEditingIp(false);
  };

  const {
    floorAnchor,
    broadcastMode,
    setBroadcastMode,
    setChatboxEnabled,
    setChatboxCustomPinnedEnabled,
    setChatboxCustomPinnedText,
    setChatboxAppleMusicEnabled,
    sendChatboxCustomMessage,
  } = useOperatingMode();

  const isChatboxActive = broadcastMode !== 'full_body';
  const isStickyOnly = broadcastMode === 'sticky_only';

  // Re-renders only when a tracker connects, disconnects or its battery changes.
  const { demo: showingDemoTrackers, trackers: trackerSummaries } =
    useAtomValue(trackerSummariesAtom);

  const connectedCount = trackerSummaries.filter((t) => t.isConnected).length;
  const avgBattery = useMemo(() => {
    const activeWithBattery = trackerSummaries.filter(
      (t) => t.isConnected && t.batteryPct != null
    );
    if (activeWithBattery.length === 0) return null;
    const sum = activeWithBattery.reduce(
      (acc, t) => acc + (t.batteryPct || 0),
      0
    );
    return Math.round(sum / activeWithBattery.length);
  }, [trackerSummaries]);
  // The home screen shows sample trackers in demo mode when none are
  // connected. Those are for looking at the interface only and must never be
  // announced to other players.
  const getBatteryEntries = useCallback(
    (compact = false) => {
      if (showingDemoTrackers) return [];
      return trackerSummaries
        .filter((t) => t.isConnected)
        .map(
          (t) =>
            `${getShortTrackerName(t.name, t.bodyPart, compact)}:${t.displayBattery}`
        );
    },
    [trackerSummaries, showingDemoTrackers]
  );

  // Poll Apple Music only while its info is actually used: the chatbox music
  // line is enabled or the broadcast panel is open. Each poll spawns osascript,
  // so it is also skipped while the window is hidden.
  const needsMusicPoll = floorAnchor.chatboxAppleMusicEnabled || isOpen;
  useEffect(() => {
    if (!needsMusicPoll) return;
    let isSubscribed = true;
    const pollMusic = async () => {
      if (document.hidden) return;
      if (electron.isElectron && electron.api.getAppleMusic) {
        try {
          const res = await electron.api.getAppleMusic();
          if (isSubscribed) setAppleMusicInfo(res);
        } catch {
          // ignore
        }
      }
    };

    pollMusic();
    const interval = setInterval(pollMusic, 5000);
    return () => {
      isSubscribed = false;
      clearInterval(interval);
    };
  }, [electron, needsMusicPoll]);

  // Combined chatbox broadcast message generator
  const settingsStatus = useChatboxSettingsStatus();
  const chatboxSynced = settingsStatus === 'ready';
  const getCombinedBroadcastMessage = useCallback(
    () =>
      buildChatboxMessage({
        mode: broadcastMode,
        // The saved flag is stale until this connection's settings arrive.
        batteryEnabled: chatboxSynced && floorAnchor.chatboxEnabled,
        stickyText: floorAnchor.chatboxCustomPinnedEnabled
          ? floorAnchor.chatboxCustomPinnedText?.trim()
          : '',
        musicText:
          floorAnchor.chatboxAppleMusicEnabled &&
          appleMusicInfo.playing &&
          appleMusicInfo.formatted
            ? MUSIC_STYLES[musicStyle].format({
                track: appleMusicInfo.track,
                artist: appleMusicInfo.artist,
                pos: appleMusicInfo.pos,
                dur: appleMusicInfo.dur,
              })
            : '',
        bpmText:
          fakeBpm.enabled && fakeBpm.formattedBpmText
            ? HEART_STYLES[heartStyle].format(fakeBpm.currentBpm)
            : '',
        batteryEntries: getBatteryEntries,
      }),
    [
      broadcastMode,
      chatboxSynced,
      floorAnchor.chatboxEnabled,
      floorAnchor.chatboxCustomPinnedEnabled,
      floorAnchor.chatboxAppleMusicEnabled,
      floorAnchor.chatboxCustomPinnedText,
      appleMusicInfo.playing,
      appleMusicInfo.formatted,
      fakeBpm.enabled,
      fakeBpm.formattedBpmText,
      fakeBpm.currentBpm,
      musicStyle,
      heartStyle,
      appleMusicInfo.track,
      appleMusicInfo.artist,
      appleMusicInfo.pos,
      appleMusicInfo.dur,
      getBatteryEntries,
    ]
  );

  const lastBroadcastMsgRef = useRef<string>('');
  const broadcastMsgGetterRef = useRef(getCombinedBroadcastMessage);
  broadcastMsgGetterRef.current = getCombinedBroadcastMessage;

  const isBroadcastingActive =
    isChatboxActive &&
    (floorAnchor.chatboxCustomPinnedEnabled ||
      floorAnchor.chatboxAppleMusicEnabled ||
      (!isStickyOnly && (floorAnchor.chatboxEnabled || fakeBpm.enabled)));
  // Nothing is sent until this connection's settings reply is in.
  const canSend = isBroadcastingActive && chatboxSynced;

  // Shared with the Test Broadcast buttons, so they can tell when there is nothing to send.
  const combinedMessage = chatboxSynced ? getCombinedBroadcastMessage() : '';
  const setChatboxMessage = useSetAtom(chatboxMessageAtom);
  useEffect(() => {
    setChatboxMessage(combinedMessage);
  }, [combinedMessage, setChatboxMessage]);

  const openPanel = useCallback(() => {
    if (panelExitTimerRef.current !== null) {
      window.clearTimeout(panelExitTimerRef.current);
      panelExitTimerRef.current = null;
    }
    setIsPanelMounted(true);
    setIsOpen(true);
  }, []);

  const closePanel = useCallback(() => {
    setIsOpen(false);
    setView('main');
    if (panelExitTimerRef.current !== null) {
      window.clearTimeout(panelExitTimerRef.current);
      panelExitTimerRef.current = null;
    }
    if (config?.performanceMode) {
      setIsPanelMounted(false);
      return;
    }
    panelExitTimerRef.current = window.setTimeout(() => {
      setIsPanelMounted(false);
      panelExitTimerRef.current = null;
    }, CHATBOX_PANEL_EXIT_MS);
  }, [config?.performanceMode]);

  useEffect(() => {
    return () => {
      if (panelExitTimerRef.current !== null) {
        window.clearTimeout(panelExitTimerRef.current);
      }
    };
  }, []);

  // Single unified periodic broadcaster
  useEffect(() => {
    if (!canSend) {
      lastBroadcastMsgRef.current = '';
      return;
    }

    const broadcast = () => {
      const msg = broadcastMsgGetterRef.current();
      if (msg && sendChatboxCustomMessage(msg)) {
        lastBroadcastMsgRef.current = msg;
      }
    };

    broadcast();
    // Like a watch: a steady update every 5 s. VRChat rate-limits faster chat updates.
    const timer = setInterval(broadcast, 5000);
    return () => clearInterval(timer);
  }, [canSend, sendChatboxCustomMessage]);

  // Send at once only for changes people notice (new song, pause, pinned text). Heart rate,
  // song progress and battery wait for the next 5 s update instead of spamming the chat.
  useEffect(() => {
    if (!canSend) return;
    const msg = broadcastMsgGetterRef.current();
    if (
      msg &&
      msg !== lastBroadcastMsgRef.current &&
      sendChatboxCustomMessage(msg)
    ) {
      lastBroadcastMsgRef.current = msg;
    }
  }, [
    canSend,
    floorAnchor.chatboxCustomPinnedText,
    appleMusicInfo.track,
    appleMusicInfo.playing,
    sendChatboxCustomMessage,
  ]);

  // Test Broadcast: send the current combined message now, only for bumps after mount.
  const sendNowCount = useAtomValue(chatboxSendNowAtom);
  const seenSendNowRef = useRef(sendNowCount);
  useEffect(() => {
    if (sendNowCount === seenSendNowRef.current) return;
    seenSendNowRef.current = sendNowCount;
    if (!chatboxSynced) return;
    const msg = broadcastMsgGetterRef.current();
    if (msg && sendChatboxCustomMessage(msg)) {
      lastBroadcastMsgRef.current = msg;
    }
  }, [sendNowCount, chatboxSynced, sendChatboxCustomMessage]);

  // Close when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        closePanel();
      }
    };
    // Escape closes the panel from anywhere (not only while focus is inside).
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isEditingIp) {
        closePanel();
        dropdownRef.current?.querySelector('button')?.focus();
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleEscape);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [closePanel, isOpen, isEditingIp]);

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 50);
    }
  }, [isOpen]);

  const handleSendMessage = (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!isChatboxActive || !sendChatboxCustomMessage(message)) return;
    setMessage('');
    setSentMessageFeedback(true);
    setTimeout(() => {
      setSentMessageFeedback(false);
    }, 1800);
  };

  const tabLabels: Record<ChatboxTab, string> = {
    pinned: 'Sticky',
    music: 'Music',
    bpm: 'BPM',
  };
  const tabIsLive = (tab: ChatboxTab) =>
    isChatboxActive &&
    (tab === 'pinned'
      ? floorAnchor.chatboxCustomPinnedEnabled
      : tab === 'music'
        ? floorAnchor.chatboxAppleMusicEnabled
        : !isStickyOnly && fakeBpm.enabled);

  return (
    <div
      ref={dropdownRef}
      style={{ WebkitAppRegion: 'no-drag' } as any}
      className={classNames(
        'chatbox-control relative flex items-center',
        isTop
          ? classNames('chatbox-control--top shrink-0', barRoot(bar))
          : 'chatbox-control--side w-full',
        isOpen && 'chatbox-control--open'
      )}
    >
      <button
        type="button"
        onClick={() => (isOpen ? closePanel() : openPanel())}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={
          isTop
            ? `Broadcast: ${broadcastModeBadge(broadcastMode)}`
            : collapsed
              ? 'Broadcast'
              : undefined
        }
        title={
          isTop
            ? `Broadcast — ${broadcastModeBadge(broadcastMode)}`
            : 'VRChat Broadcast & Telemetry HUD'
        }
        className={classNames(
          'relative flex items-center tracking-tight cursor-pointer select-none',
          !bar && 'rounded-[10px] text-ui-xs font-medium',
          isTop
            ? bar
              ? barTrigger(bar, isOpen)
              : 'h-8 gap-2 border border-[var(--material-border-subtle)] px-3'
            : classNames(
                'h-9 w-full gap-3',
                collapsed ? 'justify-center px-0' : 'px-3'
              ),
          isTop && bar
            ? ''
            : isOpen
              ? 'bg-accent-background-20/[0.12] text-accent-background-10'
              : isChatboxActive
                ? 'text-accent-background-10 hover:bg-background-10/[0.06]'
                : 'text-background-20 hover:bg-background-10/[0.06] hover:text-background-10',
          isTop &&
            !isOpen &&
            !isChatboxActive &&
            !bar &&
            'bg-background-10/[0.03]'
        )}
      >
        {isTop && bar === 'vr' ? (
          <StatusBarTile
            icon={
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            }
            label="Broadcast"
            tone={isStickyOnly ? 'warn' : isBroadcastingActive ? 'ok' : 'idle'}
          />
        ) : isTop && bar === 'desk' ? (
          <>
            <svg
              className="h-4 w-4 shrink-0 opacity-90 stroke-[2.2]"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            <span className="hidden xs:inline whitespace-nowrap">
              Broadcast
            </span>
            <span
              className={classNames(
                'hidden sm:inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-ui-2xs font-medium leading-none whitespace-nowrap',
                isStickyOnly
                  ? 'border-accent-background-20/40 bg-accent-background-20/[0.14] text-accent-background-10'
                  : isChatboxActive
                    ? 'border-status-success/40 bg-status-success/[0.12] text-status-success'
                    : 'border-[var(--material-border-subtle)] bg-background-10/[0.06] text-background-20'
              )}
              title={
                isStickyOnly
                  ? `Sticky only — ${STICKY_ONLY_HINT}`
                  : broadcastModeBadge(broadcastMode)
              }
            >
              {isBroadcastingActive && !isStickyOnly && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-status-success"
                />
              )}
              {broadcastModeBadge(broadcastMode)}
            </span>
            {(isStickyOnly || isBroadcastingActive) && (
              <span
                aria-hidden="true"
                className={classNames(
                  'h-2 w-2 shrink-0 rounded-full sm:hidden',
                  isStickyOnly ? 'bg-status-warning' : 'bg-status-success'
                )}
              />
            )}
          </>
        ) : (
          <>
            <svg
              className={classNames(
                'shrink-0 opacity-90 stroke-[2.2]',
                isTop ? 'h-4 w-4' : 'h-5 w-5'
              )}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>

            {(!collapsed || isTop) && (
              <span className="truncate">Broadcast</span>
            )}

            {/* Live broadcasting / sticky-only indicator (always has a text name). */}
            {isStickyOnly ? (
              <span
                className={classNames(
                  'shrink-0 rounded-full border border-accent-background-20/40 bg-accent-background-20/[0.12] px-1.5 py-0.5 text-ui-2xs font-semibold leading-none text-accent-background-10',
                  collapsed && !isTop
                    ? 'absolute right-1 top-0.5'
                    : isTop
                      ? ''
                      : 'ml-auto'
                )}
                title={`Sticky note only — ${STICKY_ONLY_HINT}`}
              >
                {collapsed && !isTop ? (
                  <span className="sr-only">Sticky note only</span>
                ) : (
                  'Sticky only'
                )}
                {collapsed && !isTop && <span aria-hidden="true">•</span>}
              </span>
            ) : isBroadcastingActive ? (
              <span
                className={classNames(
                  'h-2 w-2 rounded-full bg-status-success',
                  collapsed && !isTop
                    ? 'absolute right-2 top-1.5'
                    : isTop
                      ? ''
                      : 'ml-auto'
                )}
                role="img"
                aria-label="Chatbox broadcasting active"
                title="Chatbox broadcasting active"
              />
            ) : null}
          </>
        )}
      </button>

      {isPanelMounted && (
        <div
          style={{ WebkitAppRegion: 'no-drag', ...topPopover } as any}
          className={classNames(
            'chatbox-panel',
            isOpen ? 'chatbox-panel--open' : 'chatbox-panel--closing',
            barPopover(bar)
          )}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !isEditingIp) {
              closePanel();
              dropdownRef.current?.querySelector('button')?.focus();
            }
          }}
        >
          {view === 'main' ? (
            <>
              {/* Header: title, live state, settings */}
              <div className="chatbox-header flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="chatbox-title text-background-10">
                    Broadcast
                  </span>
                  <StatusDot
                    tone={
                      isStickyOnly
                        ? 'warn'
                        : isBroadcastingActive
                          ? 'ok'
                          : 'idle'
                    }
                    label={
                      isStickyOnly
                        ? 'Sticky note only'
                        : isBroadcastingActive
                          ? 'Live'
                          : 'Full body'
                    }
                    className="text-ui-2xs text-background-30"
                  />
                </div>
                <IconButton
                  label="Broadcast settings"
                  onClick={() => setView('settings')}
                >
                  <GearGlyph />
                </IconButton>
              </div>

              <div className="chatbox-body flex min-h-0 flex-1 flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <SegmentedControl
                    ariaLabel="Broadcast mode"
                    className="w-full [&>button]:flex-auto [&>button]:whitespace-nowrap"
                    value={broadcastMode}
                    onChange={setBroadcastMode}
                    options={[...BROADCAST_MODE_OPTIONS]}
                  />
                  {isStickyOnly && (
                    <p className="text-ui-2xs text-background-30">
                      {STICKY_ONLY_HINT} {STICKY_ONLY_TIMEOUT_NOTE}
                    </p>
                  )}
                </div>

                {/* What VRChat will show right now */}
                <div className="chatbox-hero-bubble flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-ui-2xs text-background-30">
                    <span>Preview</span>
                    <span className="tnum">{combinedMessage.length}/144</span>
                  </div>
                  <div className="flex min-h-[40px] items-center whitespace-pre-wrap break-words font-mono text-ui-xs text-background-10">
                    {!chatboxSynced ? (
                      <span
                        role="status"
                        className="font-sans text-ui-2xs text-background-30"
                      >
                        {settingsStatus === 'failed' ? (
                          <Localized id="broadcast-settings-sync-failed">
                            <span>Couldn't sync settings with the server.</span>
                          </Localized>
                        ) : (
                          <Localized id="broadcast-settings-sync-waiting">
                            <span>Syncing settings with the server…</span>
                          </Localized>
                        )}
                      </span>
                    ) : !isChatboxActive ? (
                      <span className="font-sans text-ui-2xs italic text-background-30">
                        Chatbox is off in Full body mode. Switch to Full body +
                        Sticky note or Sticky note only to broadcast.
                      </span>
                    ) : (
                      combinedMessage || (
                        <span className="font-sans text-ui-2xs italic text-background-30">
                          {isStickyOnly
                            ? 'Nothing is being broadcast. Switch on Sticky or Music.'
                            : 'Nothing is being broadcast. Switch on Sticky, Music or BPM.'}
                        </span>
                      )
                    )}
                  </div>
                </div>

                <SegmentedControl
                  ariaLabel="Chatbox content"
                  className="w-full [&>button]:flex-1"
                  value={activeTab}
                  onChange={setActiveTab}
                  options={chatboxTabs.map((tab) => ({
                    value: tab,
                    label: tabLabels[tab],
                    icon: tabIsLive(tab) ? (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full bg-accent-background-10"
                      />
                    ) : undefined,
                  }))}
                />

                {/* Active tab: only the controls used while playing */}
                {activeTab === 'pinned' && (
                  <div className="flex flex-col gap-2">
                    <SettingGroup title="Sticky status">
                      <SettingRow
                        label="Show sticky text"
                        description="Repeats above your avatar"
                      >
                        <Toggle
                          checked={floorAnchor.chatboxCustomPinnedEnabled}
                          onChange={setChatboxCustomPinnedEnabled}
                          label="Sticky status text"
                        />
                      </SettingRow>
                    </SettingGroup>
                    <input
                      type="text"
                      value={floorAnchor.chatboxCustomPinnedText}
                      onChange={(e) =>
                        setChatboxCustomPinnedText(e.target.value)
                      }
                      placeholder="Write your status..."
                      aria-label="Sticky status message"
                      maxLength={140}
                      className={textInput}
                    />
                  </div>
                )}

                {activeTab === 'music' && (
                  <div className="flex flex-col gap-2">
                    <SettingGroup title="Apple Music">
                      <SettingRow
                        label="Now playing"
                        description="Broadcast the current song and artist"
                      >
                        <Toggle
                          checked={floorAnchor.chatboxAppleMusicEnabled}
                          onChange={setChatboxAppleMusicEnabled}
                          label="Apple music broadcast"
                        />
                      </SettingRow>
                      <SettingRow label="Style">
                        <select
                          value={musicStyle}
                          onChange={(e) =>
                            setMusicStyle(e.target.value as typeof musicStyle)
                          }
                          aria-label="Music style"
                          className={selectClass}
                        >
                          {Object.entries(MUSIC_STYLES).map(([key, st]) => (
                            <option key={key} value={key}>
                              {st.label}
                            </option>
                          ))}
                        </select>
                      </SettingRow>
                    </SettingGroup>
                    <div className="chatbox-widget flex flex-col gap-0.5">
                      <span className="truncate text-ui-xs font-medium text-background-10">
                        {appleMusicInfo.track || 'No track playing'}
                      </span>
                      <span className="truncate text-ui-2xs text-background-30">
                        {appleMusicInfo.artist
                          ? `${appleMusicInfo.artist}${appleMusicInfo.album ? ` — ${appleMusicInfo.album}` : ''}`
                          : 'Open Apple Music on this Mac to broadcast'}
                      </span>
                    </div>
                  </div>
                )}

                {activeTab === 'bpm' && (
                  <div className="flex flex-col gap-3">
                    {isStickyOnly ? (
                      <SettingGroup title="Simulated heart rate">
                        <p className="py-2 text-ui-2xs text-background-30">
                          Simulated heart rate uses tracker motion and is
                          inactive in Sticky note only mode.
                        </p>
                      </SettingGroup>
                    ) : (
                      <>
                        <SettingGroup title="Simulated heart rate">
                          <SettingRow
                            label="Show heart rate"
                            description="Follows how you move, sit, stand and lie down in game"
                          >
                            <Toggle
                              checked={fakeBpm.enabled}
                              onChange={fakeBpm.setEnabled}
                              label="Simulated heart rate"
                            />
                          </SettingRow>
                          <SettingRow label="Heart style">
                            <select
                              value={heartStyle}
                              onChange={(e) =>
                                setHeartStyle(
                                  e.target.value as typeof heartStyle
                                )
                              }
                              aria-label="Heart style"
                              className={selectClass}
                            >
                              {Object.entries(HEART_STYLES).map(([key, st]) => (
                                <option key={key} value={key}>
                                  {st.label}
                                </option>
                              ))}
                            </select>
                          </SettingRow>
                        </SettingGroup>

                        <HeartReadout
                          bpm={
                            fakeBpm.enabled && fakeBpm.available
                              ? fakeBpm.currentBpm
                              : null
                          }
                          zone={fakeBpm.zone}
                          label={
                            !fakeBpm.enabled
                              ? 'Off'
                              : fakeBpm.available
                                ? fakeBpm.activityLabel
                                : 'Waiting for trackers'
                          }
                          history={fakeBpm.history}
                        />

                        <SettingGroup title="Your heart">
                          <SettingRow
                            label="Resting heart rate"
                            description="Your BPM when relaxed and seated"
                          >
                            <input
                              type="number"
                              inputMode="numeric"
                              min={40}
                              max={100}
                              aria-label="Resting heart rate"
                              value={fakeBpm.profile.restingBpm}
                              onChange={(e) =>
                                Number.isFinite(e.target.valueAsNumber) &&
                                fakeBpm.setProfile({
                                  ...fakeBpm.profile,
                                  restingBpm: e.target.valueAsNumber,
                                })
                              }
                              className={classNames(
                                textInput,
                                'tnum w-16 text-right'
                              )}
                            />
                          </SettingRow>
                          <SettingRow
                            label="Age"
                            description="Sets how high it can go"
                          >
                            <input
                              type="number"
                              inputMode="numeric"
                              min={10}
                              max={90}
                              aria-label="Age"
                              value={fakeBpm.profile.age}
                              onChange={(e) =>
                                Number.isFinite(e.target.valueAsNumber) &&
                                fakeBpm.setProfile({
                                  ...fakeBpm.profile,
                                  age: e.target.valueAsNumber,
                                })
                              }
                              className={classNames(
                                textInput,
                                'tnum w-16 text-right'
                              )}
                            />
                          </SettingRow>
                        </SettingGroup>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Quick message: always reachable */}
              <form
                onSubmit={handleSendMessage}
                className="chatbox-composer flex items-center gap-2"
              >
                <input
                  ref={inputRef}
                  aria-label="One-off message"
                  type="text"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  disabled={!isChatboxActive || !chatboxSynced}
                  placeholder={
                    isChatboxActive
                      ? 'Send a message in VRChat...'
                      : 'Switch from Full body to send chatbox messages'
                  }
                  maxLength={140}
                  className={classNames(
                    textInput,
                    'flex-grow disabled:cursor-not-allowed disabled:opacity-50'
                  )}
                />
                <button
                  type="submit"
                  disabled={
                    !isChatboxActive || !chatboxSynced || !message.trim()
                  }
                  className={classNames(
                    primaryButton,
                    'shrink-0 disabled:cursor-not-allowed disabled:bg-background-10/[0.1] disabled:text-background-10/40',
                    sentMessageFeedback && '!bg-status-success'
                  )}
                >
                  {sentMessageFeedback ? 'Sent' : 'Send'}
                </button>
              </form>
            </>
          ) : (
            <>
              {/* Settings view: everything that is configured once */}
              <div className="chatbox-header flex items-center gap-2">
                <IconButton label="Back" onClick={() => setView('main')}>
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                </IconButton>
                <span className="chatbox-title text-background-10">
                  Broadcast settings
                </span>
              </div>

              <div className="chatbox-body flex min-h-0 flex-1 flex-col gap-5">
                <SettingGroup title="Chatbox">
                  <SettingRow
                    label="Battery in chatbox"
                    description={
                      broadcastMode === 'full_body_sticky'
                        ? 'Add tracker battery levels and low-battery alerts'
                        : 'Needs Full body + Sticky note'
                    }
                  >
                    <Toggle
                      checked={
                        broadcastMode === 'full_body_sticky' &&
                        floorAnchor.chatboxEnabled
                      }
                      onChange={setChatboxEnabled}
                      disabled={broadcastMode !== 'full_body_sticky'}
                      label="Battery in chatbox"
                    />
                  </SettingRow>
                </SettingGroup>

                <SettingGroup title="Connection">
                  <SettingRow
                    label="Headset address"
                    description="Quest OSC target (port 9000)"
                  >
                    {isEditingIp ? (
                      <input
                        type="text"
                        value={inputIpValue}
                        onChange={(e) => setInputIpValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveTargetIp(inputIpValue);
                          if (e.key === 'Escape') setIsEditingIp(false);
                        }}
                        onBlur={() => saveTargetIp(inputIpValue)}
                        autoFocus
                        placeholder="192.168.x.x"
                        aria-label="Headset IP address"
                        className={classNames(textInput, 'w-36 font-mono')}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setInputIpValue(targetIp);
                          setIsEditingIp(true);
                        }}
                        className={classNames(ghostButton, 'font-mono')}
                        title="Edit Quest OSC target IP address"
                      >
                        {targetIp || 'Not set'}
                      </button>
                    )}
                  </SettingRow>
                  <SettingRow label="Trackers">
                    <span className="tnum text-ui-xs text-background-20">
                      {isStickyOnly
                        ? 'Muted in Sticky note only'
                        : `${connectedCount} connected${avgBattery != null ? ` · ${avgBattery}% avg battery` : ''}${showingDemoTrackers ? ' · demo' : ''}`}
                    </span>
                  </SettingRow>
                </SettingGroup>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
