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
 * "Full body + Sticky note" was stored as chatboxEnabled. Keeps that mode and turns the battery
 * toggle off. Returns null when the saved state needs no change.
 */
export function migrateChatboxFlags(saved: Partial<ChatboxFlags>): ChatboxFlags | null {
  if (typeof saved.chatboxBroadcastEnabled === 'boolean') return null;
  return {
    chatboxEnabled: false,
    chatboxOnlyMode: !!saved.chatboxOnlyMode,
    chatboxBroadcastEnabled: !!(saved.chatboxEnabled || saved.chatboxOnlyMode),
  };
}

export function applyBroadcastMode(
  mode: BroadcastMode,
  sync: (flags: BroadcastModeFlags) => void
): BroadcastModeFlags {
  const flags = broadcastModeToFlags(mode);
  sync(flags);
  return flags;
}

export interface ChatboxMessageParts {
  mode: BroadcastMode;
  /** The "Battery in chatbox" toggle (server chatboxEnabled). */
  batteryEnabled: boolean;
  /** Lines already gated by their own toggles; empty strings are skipped. */
  stickyText?: string;
  musicText?: string;
  bpmText?: string;
  /** Tracker battery line, `compact` when the full one does not fit. */
  batteryLine: (compact: boolean) => string;
}

/** The text sent to the VRChat chatbox (and shown as its preview). */
export function buildChatboxMessage({
  mode,
  batteryEnabled,
  stickyText,
  musicText,
  bpmText,
  batteryLine,
}: ChatboxMessageParts): string {
  if (mode === 'full_body') return '';
  const stickyOnly = mode === 'sticky_only';
  const lines = [stickyText, musicText, stickyOnly ? '' : bpmText].filter(
    (line): line is string => !!line
  );
  if (batteryEnabled && !stickyOnly) {
    let battLine = batteryLine(false);
    if ([...lines, battLine].filter(Boolean).join('\n').length > 140) {
      battLine = batteryLine(true);
    }
    if (battLine) lines.push(battLine);
  }
  return lines.join('\n').slice(0, 144);
}
