import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { batteryLevel, batteryRedness } from '../src/utils/battery-cells.ts';

test('battery level rounds, clamps and reports unknown charge as null', () => {
  assert.equal(batteryLevel(78.4), 78);
  assert.equal(batteryLevel(-5), 0);
  assert.equal(batteryLevel(150), 100);
  assert.equal(batteryLevel(null), null);
  assert.equal(batteryLevel(undefined), null);
  assert.equal(batteryLevel(Number.NaN), null);
});

test('the motion rim turns visibly red below 50%, full red at 10%, and stays plain when unknown', () => {
  assert.equal(batteryRedness(80, true), 0);
  assert.equal(batteryRedness(50, true), 0);
  assert.ok(batteryRedness(48, true) > 0.3, 'just under 50% is already visibly red');
  assert.ok(Math.abs(batteryRedness(30, true) - 0.65) < 1e-9);
  assert.equal(batteryRedness(10, true), 1);
  assert.equal(batteryRedness(0, true), 1);
  assert.equal(batteryRedness(null, true), 0);
  assert.equal(batteryRedness(undefined, true), 0);
});

test('the red rim stays off at every level while the battery indicator setting is off', () => {
  for (const pct of [0, 10, 30, 48, 80, null])
    assert.equal(batteryRedness(pct, false), 0);
});

test('battery indicators default to hidden and every battery visual reads the setting', () => {
  const read = (p: string) =>
    readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
  assert.match(read('hooks/config.ts'), /showBatteryIndicator: false,/);
  for (const file of [
    'components/home/HomeEmptyState.tsx',
    'components/tracker/TrackersTable.tsx',
    'components/tracker/TrackerSettings.tsx',
    'components/tracker/TrackerCard.tsx',
  ]) {
    const src = read(file);
    const renders = src.match(/<(BatteryBar|TrackerBattery)\b/g)?.length ?? 0;
    const gates =
      src.match(/(config\?\.showBatteryIndicator|showBattery) &&/g)?.length ?? 0;
    assert.ok(
      gates >= renders,
      `${file}: ${renders} battery renders, only ${gates} gated`
    );
  }
});
