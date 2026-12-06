export type BroadcastMode = 'full_body' | 'full_body_sticky' | 'sticky_only';

// chatboxBroadcastEnabled is local (chatbox on alongside trackers). chatboxOnlyMode is the server's
// Sticky-note-only flag. The server's chatboxEnabled is the separate "Battery in chatbox" toggle.
export interface BroadcastModeFlags {
  chatboxBroadcastEnabled: boolean;
  chatboxOnlyMode: boolean;
}

export const BROADCAST_MODE_OPTIONS: ReadonlyArray<{
  value: BroadcastMode;
  label: string;
}> = [
  { value: 'full_body', label: 'Full body' },
  { value: 'full_body_sticky', label: 'Full body + Sticky note' },
  { value: 'sticky_only', label: 'Sticky note only' },
];

export const STICKY_ONLY_HINT =
  // eslint-disable-next-line quotes
  "Trackers aren't sent to VRChat. Use VRChat's own sit, stand and lie poses.";

export const STICKY_ONLY_TIMEOUT_NOTE =
  'If the last tracker pose stays frozen after switching, recalibrate in VRChat.';

export function broadcastModeFromFlags(flags: BroadcastModeFlags): BroadcastMode {
  if (flags.chatboxOnlyMode) return 'sticky_only';
  if (flags.chatboxBroadcastEnabled) return 'full_body_sticky';
  return 'full_body';
}

export function broadcastModeToFlags(mode: BroadcastMode): BroadcastModeFlags {
  switch (mode) {
    case 'full_body':
      return { chatboxBroadcastEnabled: false, chatboxOnlyMode: false };
    case 'full_body_sticky':
      return { chatboxBroadcastEnabled: true, chatboxOnlyMode: false };
    case 'sticky_only':
      return { chatboxBroadcastEnabled: true, chatboxOnlyMode: true };
  }
}

export interface ChatboxFlags extends BroadcastModeFlags {
  /** "Battery in chatbox" (server chatboxEnabled). Off by default. */
  chatboxEnabled: boolean;
}

export const CHATBOX_DEFAULTS: ChatboxFlags = {
  chatboxEnabled: false,
  chatboxOnlyMode: false,
  chatboxBroadcastEnabled: false,
};

/**
 * Saved state from before the battery toggle came back has no chatboxBroadcastEnabled, and
 * "Full body + Sticky note" was stored as chatboxEnabled. Keeps that mode and never carries the
 * old chatboxEnabled forward as a battery opt-in. Returns null when the saved state needs no change.
 * Runs when the saved state is read, before any control or settings reply can touch it.
 */
export function migrateChatboxFlags(saved: Partial<ChatboxFlags>): ChatboxFlags | null {
  if (typeof saved.chatboxBroadcastEnabled === 'boolean') return null;
  return {
    chatboxEnabled: false,
    chatboxOnlyMode: !!saved.chatboxOnlyMode,
    chatboxBroadcastEnabled: !!(saved.chatboxEnabled || saved.chatboxOnlyMode),
  };
}

/** The state changes for picking a broadcast mode. Full body has no chatbox, so battery stops too. */
export function broadcastModeUpdates(mode: BroadcastMode): Partial<ChatboxFlags> {
  const flags = broadcastModeToFlags(mode);
  return mode === 'full_body' ? { ...flags, chatboxEnabled: false } : flags;
}

export interface ChatboxReply {
  chatboxEnabled?: boolean | null;
  chatboxOnly?: boolean | null;
}

/**
 * Merges the server's chatbox flags from a settings reply. The server is authoritative, and a
 * false field is left out of the reply, so a missing field means off. A value changed here in
 * the last moments (`recent`) is kept, since the reply may predate it.
 * `legacyBatteryOff`: saved state was just migrated, so a server-side battery still on from the
 * old mode switch is turned off (`turnBatteryOff` tells the caller to sync that).
 */
export function mergeChatboxReply<T extends ChatboxFlags>(
  prev: T,
  reply: ChatboxReply | null | undefined,
  recent: (key: keyof ChatboxFlags) => boolean,
  legacyBatteryOff: boolean
): { next: T; turnBatteryOff: boolean } {
  if (!reply) return { next: prev, turnBatteryOff: false };
  const batteryFromServer = !recent('chatboxEnabled');
  let battery = batteryFromServer ? !!reply.chatboxEnabled : prev.chatboxEnabled;
  const turnBatteryOff = legacyBatteryOff && batteryFromServer && battery;
  if (turnBatteryOff) battery = false;
  return {
    next: {
      ...prev,
      chatboxEnabled: battery,
      chatboxOnlyMode: recent('chatboxOnlyMode')
        ? prev.chatboxOnlyMode
        : !!reply.chatboxOnly,
    },
    turnBatteryOff,
  };
}

export const CHATBOX_MAX_LENGTH = 144;

const BATTERY_ICON = '🔋';

/** Joins whole battery entries into "🔋 a:1 b:2" within `room` characters; '' when none fit. */
export function fitBatteryEntries(entries: string[], room: number): string {
  let line = '';
  for (const entry of entries) {
    const next = `${line || BATTERY_ICON} ${entry}`;
    if (next.length > room) break;
    line = next;
  }
  return line;
}

export interface ChatboxMessageParts {
  mode: BroadcastMode;
  /** The "Battery in chatbox" toggle (server chatboxEnabled). */
  batteryEnabled: boolean;
  /** Lines already gated by their own toggles; empty strings are skipped. */
  stickyText?: string;
  musicText?: string;
  bpmText?: string;
  /** One "name:level" entry per tracker, `compact` names when the full ones do not fit. */
  batteryEntries: (compact: boolean) => string[];
}

/** The text sent to the VRChat chatbox (and shown as its preview). */
export function buildChatboxMessage({
  mode,
  batteryEnabled,
  stickyText,
  musicText,
  bpmText,
  batteryEntries,
}: ChatboxMessageParts): string {
  if (mode === 'full_body') return '';
  const stickyOnly = mode === 'sticky_only';
  const lines = [stickyText, musicText, stickyOnly ? '' : bpmText].filter(
    (line): line is string => !!line
  );
  let text = lines.join('\n').slice(0, CHATBOX_MAX_LENGTH);
  if (batteryEnabled && !stickyOnly) {
    const room = CHATBOX_MAX_LENGTH - (text ? text.length + 1 : 0);
    // All full entries when they fit, else as many whole compact entries as fit.
    const full = batteryEntries(false);
    const fullLine = fitBatteryEntries(full, room);
    const battLine =
      full.length > 0 && fullLine === `${BATTERY_ICON} ${full.join(' ')}`
        ? fullLine
        : fitBatteryEntries(batteryEntries(true), room);
    if (battLine) text = text ? `${text}\n${battLine}` : battLine;
  }
  return text;
}
