import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CHATBOX_DEFAULTS,
  applyBroadcastMode,
  buildChatboxMessage,
  migrateChatboxFlags,
  broadcastModeFromFlags,
  broadcastModeToFlags,
  type BroadcastMode,
  type BroadcastModeFlags,
} from '../src/utils/broadcast-mode.ts';

test('broadcastModeFromFlags derives all three modes from server flags', () => {
  assert.equal(
    broadcastModeFromFlags({ chatboxBroadcastEnabled: false, chatboxOnlyMode: false }),
    'full_body'
  );
  assert.equal(
    broadcastModeFromFlags({ chatboxBroadcastEnabled: true, chatboxOnlyMode: false }),
    'full_body_sticky'
  );
  assert.equal(
    broadcastModeFromFlags({ chatboxBroadcastEnabled: true, chatboxOnlyMode: true }),
    'sticky_only'
  );
  // Legacy/invalid combination normalizes safely to sticky_only.
  assert.equal(
    broadcastModeFromFlags({ chatboxBroadcastEnabled: false, chatboxOnlyMode: true }),
    'sticky_only'
  );
});

test('broadcastModeToFlags maps each mode and round-trips cleanly', () => {
  const cases: Array<[BroadcastMode, BroadcastModeFlags]> = [
    ['full_body', { chatboxBroadcastEnabled: false, chatboxOnlyMode: false }],
    ['full_body_sticky', { chatboxBroadcastEnabled: true, chatboxOnlyMode: false }],
    ['sticky_only', { chatboxBroadcastEnabled: true, chatboxOnlyMode: true }],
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
    { chatboxBroadcastEnabled: true, chatboxOnlyMode: true },
    { chatboxBroadcastEnabled: false, chatboxOnlyMode: false },
    { chatboxBroadcastEnabled: true, chatboxOnlyMode: false },
  ]);
});

const batteryLine = (compact: boolean) =>
  compact ? '🔋 Ches:87%' : '🔋 Chest:87% L-Knee:100%';

test('chatbox message has no battery text while Battery in chatbox is off', () => {
  for (const mode of ['full_body_sticky', 'sticky_only'] as const) {
    const msg = buildChatboxMessage({
      mode,
      batteryEnabled: false,
      stickyText: 'brb',
      batteryLine,
    });
    assert.equal(msg, 'brb');
    assert.ok(!msg.includes('🔋'));
  }
  // Nothing at all to send: no battery line sneaks in as filler.
  assert.equal(
    buildChatboxMessage({
      mode: 'full_body_sticky',
      batteryEnabled: false,
      batteryLine,
    }),
    ''
  );
});

test('chatbox message carries the battery line when the toggle is on', () => {
  assert.equal(
    buildChatboxMessage({
      mode: 'full_body_sticky',
      batteryEnabled: true,
      stickyText: 'brb',
      batteryLine,
    }),
    'brb\n🔋 Chest:87% L-Knee:100%'
  );
  // Too long for VRChat: the compact battery line is used instead.
  assert.equal(
    buildChatboxMessage({
      mode: 'full_body_sticky',
      batteryEnabled: true,
      stickyText: 'x'.repeat(120),
      batteryLine,
    }),
    `${'x'.repeat(120)}\n🔋 Ches:87%`
  );
});

test('battery never goes out in Full body or Sticky note only', () => {
  for (const mode of ['full_body', 'sticky_only'] as const) {
    const msg = buildChatboxMessage({
      mode,
      batteryEnabled: true,
      bpmText: '♥ 80',
      batteryLine,
    });
    assert.ok(!msg.includes('🔋'));
    assert.ok(!msg.includes('♥'));
  }
});

test('Battery in chatbox and the chatbox mode default to off', () => {
  assert.deepEqual(CHATBOX_DEFAULTS, {
    chatboxEnabled: false,
    chatboxOnlyMode: false,
    chatboxBroadcastEnabled: false,
  });
  assert.equal(broadcastModeFromFlags(CHATBOX_DEFAULTS), 'full_body');
});

test('saved state from before the toggle keeps its mode with battery off', () => {
  // "Full body + Sticky note" used to be stored as chatboxEnabled.
  assert.deepEqual(
    migrateChatboxFlags({ chatboxEnabled: true, chatboxOnlyMode: false }),
    {
      chatboxEnabled: false,
      chatboxOnlyMode: false,
      chatboxBroadcastEnabled: true,
    }
  );
  assert.deepEqual(
    migrateChatboxFlags({ chatboxEnabled: true, chatboxOnlyMode: true }),
    { chatboxEnabled: false, chatboxOnlyMode: true, chatboxBroadcastEnabled: true }
  );
  assert.deepEqual(migrateChatboxFlags({}), CHATBOX_DEFAULTS);
});

test('restored toggles persist once saved', () => {
  const saved = {
    chatboxEnabled: true,
    chatboxOnlyMode: false,
    chatboxBroadcastEnabled: true,
  };
  // Round trip through storage, then no migration touches the saved choice.
  const reloaded = JSON.parse(JSON.stringify(saved));
  assert.equal(migrateChatboxFlags(reloaded), null);
  assert.equal(broadcastModeFromFlags(reloaded), 'full_body_sticky');
  assert.equal(
    buildChatboxMessage({
      mode: broadcastModeFromFlags(reloaded),
      batteryEnabled: reloaded.chatboxEnabled,
      batteryLine,
    }),
    '🔋 Chest:87% L-Knee:100%'
  );
});
