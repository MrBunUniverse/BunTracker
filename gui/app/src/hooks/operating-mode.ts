import { atom, useAtom, useAtomValue, useStore, createStore } from 'jotai';
import { atomWithStorage, createJSONStorage } from 'jotai/utils';
import { useMemo, useCallback, useEffect } from 'react';
import { useWebsocketAPI, type WebSocketApi } from './websocket-api';
import { bonesAtom, bonesFeedCountAtom } from '@/store/app-store';
import {
  BroadcastMode,
  CHATBOX_DEFAULTS,
  broadcastModeFromFlags,
  broadcastModeUpdates,
  mergeChatboxReply,
  migrateChatboxFlags,
} from '@/utils/broadcast-mode';
import { ForcedSkeletonHeightT } from '@/utils/skeleton-height';
import {
  PendingSettings,
  SettingsSync,
  getSettingsSyncStatus,
  isRecent,
  requestSettingsWithRetry,
  switchPendingSettingsConnection,
} from '@/utils/settings-session';

export type { BroadcastMode } from '@/utils/broadcast-mode';
export {
  BROADCAST_MODE_OPTIONS,
  STICKY_ONLY_HINT,
  STICKY_ONLY_TIMEOUT_NOTE,
  broadcastModeFromFlags,
  broadcastModeToFlags,
} from '@/utils/broadcast-mode';
import {
  RpcMessage,
  LegTweaksSettingsT,
  ChangeSettingsRequestT,
  ModelSettingsT,
  SettingsRequestT,
  SettingsResponseT,
  SkeletonHeightT,
  BodyPart,
  VRCOSCSettingsT,
  OSCSettingsT,
  BoneT,
} from 'solarxr-protocol';

export type OperatingMode = 'quest_standalone' | 'pcvr';

export type TrackingProfileName = 'STANDING' | 'CROUCHING' | 'SITTING' | 'CUSTOM';

export type RecenterBehaviorMode =
  | 'KEEP_FLOOR'
  | 'REANCHOR_ON_RECENTER'
  | 'REANCHOR_ON_FULL_RESET';

export type AnchorStatus = 'CALIBRATED' | 'LOCKED' | 'FLOATING' | 'STALE';

export interface QuestStandaloneState {
  isAnchored: boolean;
  floorOffset: number; // in meters
  correctionStrength: number; // 0.0 to 1.0
  footPlant: boolean;
  skatingCorrectionStrength: number;
  hmdVerticalOffset: number; // in meters
  oscRate: number; // 30, 50, 60, 90 Hz
  /** "Battery in chatbox": tracker battery lines and low-battery alerts (server flag). */
  chatboxEnabled: boolean;
  chatboxOnlyMode: boolean;
  /** Chatbox on alongside trackers ("Full body + Sticky note"). Local only. */
  chatboxBroadcastEnabled: boolean;
  chatboxCustomPinnedEnabled: boolean;
  chatboxCustomPinnedText: string;
  chatboxAppleMusicEnabled: boolean;
  recenterBehavior: RecenterBehaviorMode;
  activeProfile: TrackingProfileName;
  lastCalibrated: number | null;
  anchorStatus: AnchorStatus;
}

export const operatingModeAtom = atomWithStorage<OperatingMode>(
  'slimevr_operating_mode',
  'quest_standalone'
);

// Local storage only covers the moment before the server answers: App asks for the server's
// settings on mount and overwrites floorClip, footPlant, correction strength, OSC rate and chatbox.
// Elevation (floorOffset) stays local: SettingsResponse's floorHeight is the skeleton floor, not the Quest elevation.
// Set when saved state from before the battery toggle was migrated on read; the next settings
// reply then turns off a server-side battery left on by the old mode switch.
let legacyBatteryOff = false;
const questStateStorage = createJSONStorage<QuestStandaloneState>(() => localStorage);
const getSavedQuestState = questStateStorage.getItem;
questStateStorage.getItem = (key, initialValue) => {
  const saved = getSavedQuestState(key, initialValue);
  const migrated = migrateChatboxFlags(saved);
  if (!migrated) return saved;
  legacyBatteryOff = true;
  return { ...saved, ...migrated };
};

const settingsSyncAtom = atom<SettingsSync<WebSocket> | null>(null);

/** The combined chatbox message right now, kept by ChatboxDropdown; '' when there is nothing to send. */
export const chatboxMessageAtom = atom('');

/** Bumped to send the current chatbox message now (Test Broadcast); ChatboxDropdown sends it. */
export const chatboxSendNowAtom = atom(0);

export const questStandaloneStateAtom = atomWithStorage<QuestStandaloneState>(
  'slimevr_quest_standalone_state_v2',
  {
    isAnchored: true,
    floorOffset: 0.0,
    correctionStrength: 0.3, // LegTweaksConfig's default on the server
    footPlant: true,
    skatingCorrectionStrength: 0.5,
    hmdVerticalOffset: 0.0,
    oscRate: 60,
    ...CHATBOX_DEFAULTS,
    chatboxCustomPinnedEnabled: false,
    chatboxCustomPinnedText: '',
    chatboxAppleMusicEnabled: false,
    recenterBehavior: 'REANCHOR_ON_FULL_RESET',
    activeProfile: 'STANDING',
    lastCalibrated: null,
    anchorStatus: 'LOCKED',
  },
  questStateStorage,
  // Read (and migrate) saved state before the first render, so no control acts on legacy values.
  { getOnInit: true }
);

type ToggleChanges = {
  floorClip?: boolean;
  footPlant?: boolean;
  skatingCorrection?: boolean;
};

const pending: PendingSettings<keyof QuestStandaloneState, ToggleChanges> = {
  connection: null,
  toggles: null,
  changedAt: {},
};

// The bones feed only runs while something needs it. Ask for it, take the next update (or what is
// there after 2 s), then let it stop again.
function nextBones(store: ReturnType<typeof createStore>): Promise<BoneT[]> {
  return new Promise((resolve) => {
    store.set(bonesFeedCountAtom, (count) => count + 1);
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      store.set(bonesFeedCountAtom, (count) => Math.max(0, count - 1));
      resolve(store.get(bonesAtom));
    };
    const unsubscribe = store.sub(bonesAtom, done);
    const timer = setTimeout(done, 2000);
  });
}
const recent = (key: keyof QuestStandaloneState) => isRecent(pending, key);

function sendSkeletonSettings(
  store: ReturnType<typeof createStore>,
  sendRPCPacket: WebSocketApi['sendRPCPacket'],
  skeletonHeight: SkeletonHeightT
) {
  // Every skeletonHeight message sets the Quest elevation on the server.
  skeletonHeight.floorHeight ??= store.get(questStandaloneStateAtom).floorOffset;
  const modelSettings = new ModelSettingsT();
  modelSettings.skeletonHeight = Object.assign(
    new ForcedSkeletonHeightT(),
    skeletonHeight
  );
  const settingsRequest = new ChangeSettingsRequestT();
  settingsRequest.modelSettings = modelSettings;
  sendRPCPacket(RpcMessage.ChangeSettingsRequest, settingsRequest);
}

export function useOperatingModeSettingsSync({
  connection,
  getConnection,
  sendRPCPacket,
  useRPCPacket,
}: WebSocketApi) {
  const store = useStore();

  useRPCPacket(RpcMessage.SettingsResponse, (settings: SettingsResponseT, source) => {
    if (source !== getConnection()) return;
    const model = settings.modelSettings;
    if (!model) return;
    switchPendingSettingsConnection(pending, source);
    const toggles = model.toggles;
    const skeleton = model.skeletonHeight;

    const changes = pending.toggles;
    if (changes && toggles) {
      pending.toggles = null;
      // Apply the change before reading the toggles back, so the panel doesn't flick to the old value.
      Object.assign(toggles, changes);
      const modelSettings = new ModelSettingsT();
      modelSettings.toggles = toggles;
      const settingsRequest = new ChangeSettingsRequestT();
      settingsRequest.modelSettings = modelSettings;
      sendRPCPacket(RpcMessage.ChangeSettingsRequest, settingsRequest);
    }

    const prev = store.get(questStandaloneStateAtom);
    const { next, turnBatteryOff } = mergeChatboxReply(
      prev,
      skeleton,
      recent,
      legacyBatteryOff
    );
    const isAnchored = toggles?.floorClip ?? prev.isAnchored;
    store.set(questStandaloneStateAtom, {
      ...next,
      isAnchored,
      anchorStatus: !isAnchored
        ? 'FLOATING'
        : prev.anchorStatus === 'FLOATING'
          ? 'LOCKED'
          : prev.anchorStatus,
      footPlant: toggles?.footPlant ?? prev.footPlant,
      correctionStrength: recent('correctionStrength')
        ? prev.correctionStrength
        : (model.legTweaks?.correctionStrength ?? prev.correctionStrength),
      oscRate: recent('oscRate') ? prev.oscRate : (skeleton?.oscRate ?? prev.oscRate),
    });

    if (skeleton) {
      legacyBatteryOff = false;
    }
    if (turnBatteryOff) {
      pending.changedAt.chatboxEnabled = Date.now();
      const skeletonHeight = new SkeletonHeightT();
      skeletonHeight.chatboxEnabled = false;
      sendSkeletonSettings(store, sendRPCPacket, skeletonHeight);
    }
    if (
      skeleton &&
      getSettingsSyncStatus(source, store.get(settingsSyncAtom)) !== 'ready'
    ) {
      store.set(settingsSyncAtom, { connection: source, status: 'ready' });
    }
  });

  useEffect(() => {
    if (connection !== getConnection()) return;
    switchPendingSettingsConnection(pending, connection);
    if (store.get(settingsSyncAtom)?.connection !== connection) {
      store.set(settingsSyncAtom, null);
    }
    if (!connection) return;

    return requestSettingsWithRetry(
      () => sendRPCPacket(RpcMessage.SettingsRequest, new SettingsRequestT()),
      () =>
        getConnection() === connection &&
        getSettingsSyncStatus(connection, store.get(settingsSyncAtom)) === 'waiting',
      () => store.set(settingsSyncAtom, { connection, status: 'failed' })
    );
  }, [connection, getConnection, sendRPCPacket, store]);
}

export function useChatboxSettingsStatus() {
  const { connection } = useWebsocketAPI();
  const sync = useAtomValue(settingsSyncAtom);
  return getSettingsSyncStatus(connection, sync);
}

export function useOperatingMode() {
  const [mode, setMode] = useAtom(operatingModeAtom);
  const [state, setState] = useAtom(questStandaloneStateAtom);
  const { connection, getConnection, sendRPCPacket } = useWebsocketAPI();
  // Read bones on demand to avoid subscribing each consumer to the live feed.
  const store = useStore();

  const isQuestStandalone = useMemo(() => mode === 'quest_standalone', [mode]);
  const isPCVR = useMemo(() => mode === 'pcvr', [mode]);

  const toggleMode = () => {
    const nextMode: OperatingMode =
      mode === 'quest_standalone' ? 'pcvr' : 'quest_standalone';
    setMode(nextMode);

    const settingsRequest = new ChangeSettingsRequestT();
    const vrcOsc = new VRCOSCSettingsT();
    const oscSettings = new OSCSettingsT();
    oscSettings.enabled = nextMode === 'quest_standalone';
    vrcOsc.oscSettings = oscSettings;
    vrcOsc.oscqueryEnabled = true;
    settingsRequest.vrcOsc = vrcOsc;
    sendRPCPacket(RpcMessage.ChangeSettingsRequest, settingsRequest);
  };

  /** Sends only the settings named in `updates`; everything else is left alone. */
  const syncToServer = (updates: Partial<QuestStandaloneState>) => {
    if (!connection || connection !== getConnection()) return;
    switchPendingSettingsConnection(pending, connection);
    for (const key of Object.keys(updates) as (keyof QuestStandaloneState)[]) {
      pending.changedAt[key] = Date.now();
    }
    const toggleChanges: ToggleChanges = {};
    if (updates.isAnchored !== undefined) {
      toggleChanges.floorClip = updates.isAnchored;
    }
    if (updates.footPlant !== undefined) {
      toggleChanges.footPlant = updates.footPlant;
    }
    if (updates.skatingCorrectionStrength !== undefined) {
      toggleChanges.skatingCorrection = updates.skatingCorrectionStrength > 0.05;
    }
    if (Object.keys(toggleChanges).length > 0) {
      pending.toggles = { ...pending.toggles, ...toggleChanges };
      sendRPCPacket(RpcMessage.SettingsRequest, new SettingsRequestT());
    }

    if (updates.correctionStrength !== undefined) {
      const legTweaks = new LegTweaksSettingsT();
      legTweaks.correctionStrength = updates.correctionStrength;
      const modelSettings = new ModelSettingsT();
      modelSettings.legTweaks = legTweaks;
      const settingsRequest = new ChangeSettingsRequestT();
      settingsRequest.modelSettings = modelSettings;
      sendRPCPacket(RpcMessage.ChangeSettingsRequest, settingsRequest);
    }

    if (
      updates.floorOffset !== undefined ||
      updates.oscRate !== undefined ||
      updates.chatboxEnabled !== undefined ||
      updates.chatboxOnlyMode !== undefined
    ) {
      const skeletonHeight = new SkeletonHeightT();
      if (updates.floorOffset !== undefined) {
        skeletonHeight.floorHeight = updates.floorOffset;
      }
      if (updates.oscRate !== undefined) skeletonHeight.oscRate = updates.oscRate;
      if (updates.chatboxEnabled !== undefined) {
        skeletonHeight.chatboxEnabled = updates.chatboxEnabled;
      }
      if (updates.chatboxOnlyMode !== undefined) {
        skeletonHeight.chatboxOnly = updates.chatboxOnlyMode;
      }
      sendSkeletonSettings(store, sendRPCPacket, skeletonHeight);
    }
  };

  // Memoised: ChatboxDropdown's effects depend on these, and a new function each render would resend in a loop.
  // Sends the same combined message as the periodic broadcast (built in ChatboxDropdown), so a
  // test never replaces the sticky note, music or heart rate with a battery-only message.
  const triggerChatboxStatus = useCallback(() => {
    store.set(chatboxSendNowAtom, (n) => n + 1);
  }, [store]);

  const sendChatboxCustomMessage = useCallback(
    (message: string) => {
      const text = message.trim();
      if (
        !text ||
        connection !== getConnection() ||
        getSettingsSyncStatus(connection, store.get(settingsSyncAtom)) !== 'ready'
      )
        return false;
      const skeletonHeight = new SkeletonHeightT();
      skeletonHeight.chatboxMessage = text;
      sendSkeletonSettings(store, sendRPCPacket, skeletonHeight);
      return true;
    },
    [connection, getConnection, sendRPCPacket, store]
  );

  const toggleFloorAnchor = () => {
    const nextState = !state.isAnchored;
    const nextStatus: AnchorStatus = nextState ? 'LOCKED' : 'FLOATING';

    syncToServer({ isAnchored: nextState, anchorStatus: nextStatus });
    setState((prev) => ({
      ...prev,
      isAnchored: nextState,
      anchorStatus: nextStatus,
      lastCalibrated: Date.now(),
    }));
  };

  const setFloorHeight = (heightMeters: number) => {
    // Whole centimetres: the server stores a 32-bit float, and stepping from its value otherwise drifts to "-0 cm".
    const clamped = Math.round(Math.max(-3.0, Math.min(3.0, heightMeters)) * 100) / 100;
    syncToServer({ floorOffset: clamped });
    setState((prev) => ({
      ...prev,
      floorOffset: clamped,
      anchorStatus: prev.isAnchored ? 'CALIBRATED' : 'FLOATING',
      lastCalibrated: Date.now(),
    }));
  };

  const adjustFloorHeight = (deltaCm: number) => {
    const newOffset = state.floorOffset + deltaCm / 100;
    setFloorHeight(newOffset);
  };

  const triggerFloorCalibration = async () => {
    let calculatedOffset = 0;
    const bones = await nextBones(store);
    const leftFoot = bones.find(
      (b) => b.bodyPart === BodyPart.LEFT_FOOT || b.bodyPart === BodyPart.LEFT_LOWER_LEG
    );
    const rightFoot = bones.find(
      (b) =>
        b.bodyPart === BodyPart.RIGHT_FOOT || b.bodyPart === BodyPart.RIGHT_LOWER_LEG
    );

    if (
      leftFoot?.headPositionG?.y !== undefined &&
      rightFoot?.headPositionG?.y !== undefined
    ) {
      calculatedOffset = Math.min(leftFoot.headPositionG.y, rightFoot.headPositionG.y);
    }

    syncToServer({
      isAnchored: true,
      floorOffset: Math.max(0, calculatedOffset),
      anchorStatus: 'CALIBRATED',
    });

    setState((prev) => ({
      ...prev,
      isAnchored: true,
      floorOffset: Math.max(0, calculatedOffset),
      anchorStatus: 'CALIBRATED',
      lastCalibrated: Date.now(),
    }));
  };

  const setCorrectionStrength = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    syncToServer({ correctionStrength: clamped });
    setState((prev) => ({ ...prev, correctionStrength: clamped }));
  };

  const setFootPlant = (val: boolean) => {
    syncToServer({ footPlant: val });
    setState((prev) => ({ ...prev, footPlant: val }));
  };

  const setSkatingCorrectionStrength = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    syncToServer({ skatingCorrectionStrength: clamped });
    setState((prev) => ({ ...prev, skatingCorrectionStrength: clamped }));
  };

  const setHmdVerticalOffset = (valMeters: number) => {
    setState((prev) => ({ ...prev, hmdVerticalOffset: valMeters }));
  };

  const setOscRate = (rate: number) => {
    setState((prev) => ({ ...prev, oscRate: rate }));
    syncToServer({ oscRate: rate });
  };

  const setRecenterBehavior = (mode: RecenterBehaviorMode) => {
    setState((prev) => ({ ...prev, recenterBehavior: mode }));
  };

  const selectProfile = (profile: TrackingProfileName) => {
    let profileSettings: Partial<QuestStandaloneState> = {
      activeProfile: profile,
    };

    if (profile === 'STANDING') {
      profileSettings = {
        activeProfile: 'STANDING',
        isAnchored: true,
        correctionStrength: 0.5,
        footPlant: true,
        skatingCorrectionStrength: 0.5,
        anchorStatus: 'LOCKED',
      };
    } else if (profile === 'CROUCHING') {
      profileSettings = {
        activeProfile: 'CROUCHING',
        isAnchored: true,
        correctionStrength: 0.7,
        footPlant: true,
        skatingCorrectionStrength: 0.3,
        anchorStatus: 'LOCKED',
      };
    } else if (profile === 'SITTING') {
      profileSettings = {
        activeProfile: 'SITTING',
        isAnchored: false,
        correctionStrength: 0.2,
        footPlant: false,
        skatingCorrectionStrength: 0.0,
        anchorStatus: 'FLOATING',
      };
    }

    syncToServer(profileSettings);
    setState((prev) => ({ ...prev, ...profileSettings }));
  };

  const broadcastMode = useMemo(
    () =>
      broadcastModeFromFlags({
        chatboxBroadcastEnabled: state.chatboxBroadcastEnabled,
        chatboxOnlyMode: state.chatboxOnlyMode,
      }),
    [state.chatboxBroadcastEnabled, state.chatboxOnlyMode]
  );

  const setBroadcastMode = (nextMode: BroadcastMode) => {
    const updates = broadcastModeUpdates(nextMode);
    setState((prev) => ({ ...prev, ...updates }));
    syncToServer(updates);
  };

  const setChatboxEnabled = (val: boolean) => {
    legacyBatteryOff = false;
    setState((prev) => ({ ...prev, chatboxEnabled: val }));
    syncToServer({ chatboxEnabled: val });
  };

  const setChatboxOnlyMode = (val: boolean) => {
    setState((prev) => ({ ...prev, chatboxOnlyMode: val }));
    syncToServer({ chatboxOnlyMode: val });
  };

  const setChatboxCustomPinnedEnabled = (val: boolean) => {
    setState((prev) => ({ ...prev, chatboxCustomPinnedEnabled: val }));
  };

  const setChatboxCustomPinnedText = (text: string) => {
    setState((prev) => ({ ...prev, chatboxCustomPinnedText: text }));
  };

  const setChatboxAppleMusicEnabled = (val: boolean) => {
    setState((prev) => ({ ...prev, chatboxAppleMusicEnabled: val }));
  };

  const resetToDefaults = () => {
    selectProfile('STANDING');
  };

  return {
    mode,
    isQuestStandalone,
    isPCVR,
    toggleMode,
    floorAnchor: state,
    toggleFloorAnchor,
    triggerFloorCalibration,
    adjustFloorHeight,
    setFloorHeight,
    setCorrectionStrength,
    setFootPlant,
    setSkatingCorrectionStrength,
    setHmdVerticalOffset,
    setOscRate,
    broadcastMode,
    setBroadcastMode,
    setChatboxEnabled,
    setChatboxOnlyMode,
    setChatboxCustomPinnedEnabled,
    setChatboxCustomPinnedText,
    setChatboxAppleMusicEnabled,
    triggerChatboxStatus,
    sendChatboxCustomMessage,
    setRecenterBehavior,
    selectProfile,
    resetToDefaults,
  };
}
