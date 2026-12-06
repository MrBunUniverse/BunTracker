import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Builder, ByteBuffer } from 'flatbuffers';
import { SkeletonHeight, SkeletonHeightT } from 'solarxr-protocol';
import {
  CHATBOX_DEFAULTS,
  broadcastModeFromFlags,
  broadcastModeToFlags,
  broadcastModeUpdates,
  buildChatboxMessage,
  fitBatteryEntries,
  mergeChatboxReply,
  migrateChatboxFlags,
  type BroadcastMode,
  type BroadcastModeFlags,
  type ChatboxFlags,
} from '../src/utils/broadcast-mode.ts';
import { ForcedSkeletonHeightT } from '../src/utils/skeleton-height.ts';
import {
  clearPendingSettings,
  isRecent,
  type PendingSettings,
} from '../src/utils/settings-session.ts';

const notRecent = () => false;
const recentOnly =
  (...keys: Array<keyof ChatboxFlags>) =>
  (key: keyof ChatboxFlags) =>
    keys.includes(key);

test('broadcastModeFromFlags derives all three modes', () => {
  const from = (chatboxBroadcastEnabled: boolean, chatboxOnlyMode: boolean) =>
    broadcastModeFromFlags({ chatboxBroadcastEnabled, chatboxOnlyMode });
  assert.equal(from(false, false), 'full_body');
  assert.equal(from(true, false), 'full_body_sticky');
  assert.equal(from(true, true), 'sticky_only');
  assert.equal(from(false, true), 'sticky_only');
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

test('picking a mode never turns battery on; Full body turns it off', () => {
  assert.equal(broadcastModeUpdates('full_body').chatboxEnabled, false);
  assert.equal('chatboxEnabled' in broadcastModeUpdates('full_body_sticky'), false);
  assert.equal('chatboxEnabled' in broadcastModeUpdates('sticky_only'), false);
});

const batteryEntries = (compact: boolean) =>
  compact ? ['Ches:87%', 'LKne:100%'] : ['Chest:87%', 'L-Knee:100%'];

test('chatbox message has no battery text while Battery in chatbox is off', () => {
  for (const mode of ['full_body_sticky', 'sticky_only'] as const) {
    const msg = buildChatboxMessage({
      mode,
      batteryEnabled: false,
      stickyText: 'brb',
      batteryEntries,
    });
    assert.equal(msg, 'brb');
  }
  assert.equal(
    buildChatboxMessage({
      mode: 'full_body_sticky',
      batteryEnabled: false,
      batteryEntries,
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
      batteryEntries,
    }),
    'brb\n🔋 Chest:87% L-Knee:100%'
  );
});

test('battery never goes out in Full body or Sticky note only', () => {
  for (const mode of ['full_body', 'sticky_only'] as const) {
    const msg = buildChatboxMessage({
      mode,
      batteryEnabled: true,
      bpmText: '♥ 80',
      batteryEntries,
    });
    assert.ok(!msg.includes('🔋'));
    assert.ok(!msg.includes('♥'));
  }
});

test('a long sticky note keeps whole battery entries or drops the line', () => {
  const fits = (sticky: string) =>
    buildChatboxMessage({
      mode: 'full_body_sticky',
      batteryEnabled: true,
      stickyText: sticky,
      batteryEntries,
    });
  // Room for the compact line only.
  assert.equal(fits('x'.repeat(122)), `${'x'.repeat(122)}\n🔋 Ches:87% LKne:100%`);
  // Room for one compact entry: the other is dropped, never cut mid-entry.
  assert.equal(fits('x'.repeat(130)), `${'x'.repeat(130)}\n🔋 Ches:87%`);
  // No room for any entry: no bare "🔋".
  assert.equal(fits('x'.repeat(140)), 'x'.repeat(140));
  for (const n of [100, 120, 130, 135, 140, 144, 160]) {
    const msg = fits('x'.repeat(n));
    assert.ok(msg.length <= 144);
    assert.ok(!/🔋\s*$/.test(msg));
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

test('settings reply is authoritative: missing or false battery means off', () => {
  const saved = {
    ...CHATBOX_DEFAULTS,
    chatboxEnabled: true,
    chatboxBroadcastEnabled: true,
  };
  // After a server restart the reply leaves out the false field.
  for (const reply of [{}, { chatboxEnabled: null }, { chatboxEnabled: false }]) {
    const { next, turnBatteryOff } = mergeChatboxReply(saved, reply, notRecent, false);
    assert.equal(next.chatboxEnabled, false);
    assert.equal(next.chatboxOnlyMode, false);
    assert.equal(turnBatteryOff, false);
  }
  const on = mergeChatboxReply(
    CHATBOX_DEFAULTS,
    { chatboxEnabled: true },
    notRecent,
    false
  );
  assert.equal(on.next.chatboxEnabled, true);
  // A toggle changed just now is kept over a reply that predates it.
  const kept = mergeChatboxReply(
    { ...CHATBOX_DEFAULTS, chatboxEnabled: true },
    {},
    recentOnly('chatboxEnabled'),
    false
  );
  assert.equal(kept.next.chatboxEnabled, true);
  // No skeleton in the reply: nothing changes.
  assert.equal(mergeChatboxReply(saved, undefined, notRecent, false).next, saved);
});

// The old mode switch stored "Full body + Sticky note" as chatboxEnabled, and the live server
// may still have it on from that switch.
const legacySaved = { chatboxEnabled: true, chatboxOnlyMode: false };

test('legacy config, reply first: mode kept, battery off, server told to stop', () => {
  const migrated = migrateChatboxFlags(legacySaved);
  assert.deepEqual(migrated, {
    chatboxEnabled: false,
    chatboxOnlyMode: false,
    chatboxBroadcastEnabled: true,
  });
  const { next, turnBatteryOff } = mergeChatboxReply(
    migrated!,
    { chatboxEnabled: true },
    notRecent,
    true
  );
  assert.equal(next.chatboxEnabled, false);
  assert.equal(turnBatteryOff, true);
  assert.equal(broadcastModeFromFlags(next), 'full_body_sticky');
  // Already migrated: the next read changes nothing.
  assert.equal(migrateChatboxFlags(next), null);
});

test('legacy config, mode click first: the old flag never becomes battery on', () => {
  const migrated = migrateChatboxFlags(legacySaved)!;
  const clicked = { ...migrated, ...broadcastModeUpdates('full_body_sticky') };
  assert.equal(clicked.chatboxEnabled, false);
  const { next, turnBatteryOff } = mergeChatboxReply(
    clicked,
    { chatboxEnabled: true },
    recentOnly('chatboxBroadcastEnabled', 'chatboxOnlyMode'),
    true
  );
  assert.equal(next.chatboxEnabled, false);
  assert.equal(turnBatteryOff, true);
});

test('legacy config, battery opt-in click first: the choice is kept', () => {
  const migrated = migrateChatboxFlags(legacySaved)!;
  const clicked = { ...migrated, chatboxEnabled: true };
  const { next, turnBatteryOff } = mergeChatboxReply(
    clicked,
    {},
    recentOnly('chatboxEnabled'),
    true
  );
  assert.equal(next.chatboxEnabled, true);
  assert.equal(turnBatteryOff, false);
});

test('legacy Sticky note only and empty saved state migrate cleanly', () => {
  assert.deepEqual(
    migrateChatboxFlags({ chatboxEnabled: true, chatboxOnlyMode: true }),
    {
      chatboxEnabled: false,
      chatboxOnlyMode: true,
      chatboxBroadcastEnabled: true,
    }
  );
  assert.deepEqual(migrateChatboxFlags({}), CHATBOX_DEFAULTS);
});

test('restored toggles persist once saved', () => {
  const saved = {
    chatboxEnabled: true,
    chatboxOnlyMode: false,
    chatboxBroadcastEnabled: true,
  };
  const reloaded = JSON.parse(JSON.stringify(saved));
  assert.equal(migrateChatboxFlags(reloaded), null);
  assert.equal(broadcastModeFromFlags(reloaded), 'full_body_sticky');
  // The live server agrees (battery on): the opt-in stays.
  const { next } = mergeChatboxReply(
    reloaded,
    { chatboxEnabled: true },
    notRecent,
    false
  );
  assert.equal(next.chatboxEnabled, true);
});

function packAndRead(fields: Partial<SkeletonHeightT>) {
  const builder = new Builder(64);
  builder.finish(Object.assign(new ForcedSkeletonHeightT(), fields).pack(builder));
  return SkeletonHeight.getRootAsSkeletonHeight(new ByteBuffer(builder.asUint8Array()));
}

test('skeleton height with only chatboxTrigger has no message offset', () => {
  const read = packAndRead({ chatboxTrigger: true });
  assert.equal(read.chatboxMessage(), null);
  assert.equal(read.chatboxTrigger(), true);
  assert.equal(read.chatboxEnabled(), null);
  assert.equal(read.chatboxOnly(), null);
});

test('skeleton height with only chatboxEnabled=false keeps the false', () => {
  const read = packAndRead({ chatboxEnabled: false });
  assert.equal(read.chatboxMessage(), null);
  assert.equal(read.chatboxEnabled(), false);
  assert.equal(read.chatboxTrigger(), null);
});

test('skeleton height still carries a message and zero floor', () => {
  const read = packAndRead({ chatboxMessage: 'hi', floorHeight: 0 });
  assert.equal(read.chatboxMessage(), 'hi');
  assert.equal(read.floorHeight(), 0);
});

test('a tracker name with a space is never split', () => {
  // 137-char sticky note leaves 6 characters: "🔋 IMU" would fit, "🔋 IMU 1:87%" does not.
  const msg = buildChatboxMessage({
    mode: 'full_body_sticky',
    batteryEnabled: true,
    stickyText: 'x'.repeat(137),
    batteryEntries: () => ['IMU 1:87%'],
  });
  assert.equal(msg, 'x'.repeat(137));
  assert.equal(fitBatteryEntries(['IMU 1:87%', 'IMU 2:90%'], 13), '🔋 IMU 1:87%');
  assert.equal(fitBatteryEntries(['IMU 1:87%'], 11), '');
  assert.equal(fitBatteryEntries([], 144), '');
});

test('after a reconnect the server off value wins over a pending local change', () => {
  const pending: PendingSettings<keyof ChatboxFlags, never> = {
    toggles: null,
    changedAt: { chatboxEnabled: Date.now() },
  };
  const recent = (key: keyof ChatboxFlags) => isRecent(pending, key);
  const saved = {
    ...CHATBOX_DEFAULTS,
    chatboxEnabled: true,
    chatboxBroadcastEnabled: true,
  };
  // Still connected: the fresh local change is kept.
  assert.equal(mergeChatboxReply(saved, {}, recent, false).next.chatboxEnabled, true);
  // Disconnected: pending changes are dropped, and the restarted server's off value wins.
  clearPendingSettings(pending);
  assert.equal(mergeChatboxReply(saved, {}, recent, false).next.chatboxEnabled, false);
});

test('battery stays out until the current connection has replied', () => {
  const saved = {
    ...CHATBOX_DEFAULTS,
    chatboxEnabled: true,
    chatboxBroadcastEnabled: true,
  };
  // ChatboxDropdown passes `synced && chatboxEnabled`.
  const message = (synced: boolean) =>
    buildChatboxMessage({
      mode: broadcastModeFromFlags(saved),
      batteryEnabled: synced && saved.chatboxEnabled,
      stickyText: 'brb',
      batteryEntries,
    });
  assert.equal(message(false), 'brb');
  assert.equal(message(true), 'brb\n🔋 Chest:87% L-Knee:100%');
});
