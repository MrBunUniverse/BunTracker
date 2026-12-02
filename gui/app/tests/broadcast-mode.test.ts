import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyBroadcastMode,
  broadcastModeFromFlags,
  broadcastModeToFlags,
  type BroadcastMode,
  type BroadcastModeFlags,
} from '../src/utils/broadcast-mode.ts';

test('broadcastModeFromFlags derives all three modes from server flags', () => {
  assert.equal(
    broadcastModeFromFlags({ chatboxEnabled: false, chatboxOnlyMode: false }),
    'full_body'
  );
  assert.equal(
    broadcastModeFromFlags({ chatboxEnabled: true, chatboxOnlyMode: false }),
    'full_body_sticky'
  );
  assert.equal(
    broadcastModeFromFlags({ chatboxEnabled: true, chatboxOnlyMode: true }),
    'sticky_only'
  );
  // Legacy/invalid combination normalizes safely to sticky_only.
  assert.equal(
    broadcastModeFromFlags({ chatboxEnabled: false, chatboxOnlyMode: true }),
    'sticky_only'
  );
});

test('broadcastModeToFlags maps each mode and round-trips cleanly', () => {
  const cases: Array<[BroadcastMode, BroadcastModeFlags]> = [
    ['full_body', { chatboxEnabled: false, chatboxOnlyMode: false }],
    ['full_body_sticky', { chatboxEnabled: true, chatboxOnlyMode: false }],
    ['sticky_only', { chatboxEnabled: true, chatboxOnlyMode: true }],
  ];

  for (const [mode, expectedFlags] of cases) {
    const flags = broadcastModeToFlags(mode);
    assert.deepEqual(flags, expectedFlags);
    assert.equal(broadcastModeFromFlags(flags), mode);
  }
});

test('applyBroadcastMode sends both flags in a single server sync', () => {
  const syncedPayloads: BroadcastModeFlags[] = [];
  const sync = (flags: BroadcastModeFlags) => {
    syncedPayloads.push(flags);
  };

  applyBroadcastMode('sticky_only', sync);
  applyBroadcastMode('full_body', sync);
  applyBroadcastMode('full_body_sticky', sync);

  assert.equal(syncedPayloads.length, 3);
  assert.deepEqual(syncedPayloads, [
    { chatboxEnabled: true, chatboxOnlyMode: true },
    { chatboxEnabled: false, chatboxOnlyMode: false },
    { chatboxEnabled: true, chatboxOnlyMode: false },
  ]);
});
