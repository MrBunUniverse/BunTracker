export const RECENT_MS = 2000;

export interface PendingSettings<K extends string, T, C = WebSocket> {
  connection: C | null;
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
  pending: Pick<PendingSettings<K, unknown>, 'changedAt'>,
  key: K,
  now = Date.now()
): boolean {
  const changedAt = pending.changedAt[key];
  return changedAt !== undefined && now - changedAt < RECENT_MS;
}

export function switchPendingSettingsConnection<K extends string, T, C>(
  pending: PendingSettings<K, T, C>,
  connection: C | null
) {
  if (pending.connection === connection) return;
  pending.connection = connection;
  pending.toggles = null;
  pending.changedAt = {};
}

export type SettingsSync<C> = {
  connection: C;
  status: 'ready' | 'failed';
};

export function getSettingsSyncStatus<C>(
  connection: C | null,
  sync: SettingsSync<C> | null
) {
  return connection !== null && sync?.connection === connection
    ? sync.status
    : 'waiting';
}

const SETTINGS_RETRY_DELAYS = [2000, 4000, 8000];
const SETTINGS_FINAL_TIMEOUT = 8000;

export function requestSettingsWithRetry(
  request: () => void,
  isWaiting: () => boolean,
  fail: () => void
) {
  let timer: ReturnType<typeof setTimeout>;
  let attempt = 0;

  function run() {
    if (!isWaiting()) return;
    request();
    const delay = SETTINGS_RETRY_DELAYS[attempt++];
    timer = setTimeout(
      delay === undefined ? finish : run,
      delay ?? SETTINGS_FINAL_TIMEOUT
    );
  }

  function finish() {
    if (isWaiting()) fail();
  }

  run();
  return () => clearTimeout(timer);
}
