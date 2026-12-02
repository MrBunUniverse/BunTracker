export type BroadcastMode = 'full_body' | 'full_body_sticky' | 'sticky_only';

export interface BroadcastModeFlags {
  chatboxEnabled: boolean;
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
  'VRChat drops stopped OSC trackers after ~10 s; reset your avatar if poses stay frozen.';

export function broadcastModeFromFlags(flags: BroadcastModeFlags): BroadcastMode {
  if (flags.chatboxOnlyMode) return 'sticky_only';
  if (flags.chatboxEnabled) return 'full_body_sticky';
  return 'full_body';
}

export function broadcastModeToFlags(mode: BroadcastMode): BroadcastModeFlags {
  switch (mode) {
    case 'full_body':
      return { chatboxEnabled: false, chatboxOnlyMode: false };
    case 'full_body_sticky':
      return { chatboxEnabled: true, chatboxOnlyMode: false };
    case 'sticky_only':
      return { chatboxEnabled: true, chatboxOnlyMode: true };
  }
}

export function applyBroadcastMode(
  mode: BroadcastMode,
  sync: (flags: BroadcastModeFlags) => void
): BroadcastModeFlags {
  const flags = broadcastModeToFlags(mode);
  sync(flags);
  return flags;
}
