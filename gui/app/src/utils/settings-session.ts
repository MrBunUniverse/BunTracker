// Local changes still waiting for the server, shared by every useOperatingMode instance.
export const RECENT_MS = 2000;

export interface PendingSettings<K extends string, T> {
  // The server replaces every model toggle named in a request and treats the ones left out as
  // off. To change one toggle, read the server's current set and send it back with only that
  // toggle altered.
  toggles: T | null;
  // When each value was last changed here. A response to a request sent just before that change
  // still carries the old value, and must not refill the panel with it.
  // ponytail: a time window, not request tracking; a server slower than this can still flick a value back.
  changedAt: Partial<Record<K, number>>;
}

export function isRecent<K extends string>(
  pending: PendingSettings<K, unknown>,
  key: K,
  now = Date.now()
): boolean {
  return now - (pending.changedAt[key] ?? 0) < RECENT_MS;
}

/** On disconnect: the next server may be a restarted one, so its values win outright. */
export function clearPendingSettings<K extends string, T>(
  pending: PendingSettings<K, T>
) {
  pending.toggles = null;
  pending.changedAt = {};
}
