import classNames from 'classnames';
import { useAtomValue } from 'jotai';
import { assignedTrackerSetAtom } from '@/store/app-store';
import {
  BROADCAST_MODE_OPTIONS,
  STICKY_ONLY_HINT,
  STICKY_ONLY_TIMEOUT_NOTE,
  chatboxMessageAtom,
  useOperatingMode,
} from '@/hooks/operating-mode';
import { useTrackerPresets } from '@/hooks/presets';
import { useState, useEffect, useRef } from 'react';
import { SegmentedControl } from '@/components/commons/SegmentedControl';
import { SettingGroup, SettingRow } from '@/components/commons/SettingRow';
import { Slider } from '@/components/commons/Slider';
import { Toggle } from '@/components/commons/Toggle';
import { StatusBarTile } from '@/components/shell/StatusBarTile';
import { useTopBarPopover } from '@/hooks/top-bar-popover';
import {
  barPopover,
  barRoot,
  barTrigger,
  useStatusBarMode,
} from '@/components/shell/status-bar-mode';

const buttonBase =
  'inline-flex h-8 items-center justify-center rounded-[8px] px-3 text-ui-xs font-medium transition-colors cursor-pointer select-none active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-background-20/70';
const ghostButton = `${buttonBase} text-background-20 hover:bg-background-10/[0.08] hover:text-background-10`;
const solidButton = `${buttonBase} bg-background-10/[0.1] text-background-10 hover:bg-background-10/[0.16]`;
const sentButton = `${buttonBase} bg-status-success/15 text-status-success`;
const stepButton = `${buttonBase} !h-7 !w-7 shrink-0 !px-0 bg-background-10/[0.08] text-background-20 hover:bg-background-10/[0.14] hover:text-background-10`;

function QuestIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-4l-2-3h-2l-2 3H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

export function QuestDiagnosticsCard() {
  const {
    floorAnchor,
    toggleFloorAnchor,
    triggerFloorCalibration,
    adjustFloorHeight,
    setFloorHeight,
    setCorrectionStrength,
    setFootPlant,
    setOscRate,
    broadcastMode,
    setBroadcastMode,
    triggerChatboxStatus,
  } = useOperatingMode();

  const isStickyOnly = broadcastMode === 'sticky_only';

  const [isEditingElevation, setIsEditingElevation] = useState(false);
  const [elevationInputVal, setElevationInputVal] = useState('');
  const elevationInputRef = useRef<HTMLInputElement>(null);

  const handleStartEditElevation = () => {
    const currentCm = Math.round(floorAnchor.floorOffset * 100);
    setElevationInputVal(currentCm.toString());
    setIsEditingElevation(true);
  };

  useEffect(() => {
    if (isEditingElevation && elevationInputRef.current) {
      elevationInputRef.current.focus();
      elevationInputRef.current.select();
    }
  }, [isEditingElevation]);

  const handleCommitElevation = () => {
    setIsEditingElevation(false);
    const cleaned = elevationInputVal.trim();
    if (!cleaned) return;
    const parsed = parseFloat(cleaned);
    if (!isNaN(parsed)) {
      const clamped = Math.max(-300, Math.min(300, parsed));
      setFloorHeight(clamped / 100);
    }
  };

  const handleElevationKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleCommitElevation();
    } else if (e.key === 'Escape') {
      setIsEditingElevation(false);
    }
  };

  useEffect(() => {
    const onDelta = (e: CustomEvent<number>) => {
      adjustFloorHeight(e.detail);
    };
    const onReset = () => {
      setFloorHeight(0);
    };
    window.addEventListener('tray-elevation-delta', onDelta as EventListener);
    window.addEventListener('tray-elevation-reset-event', onReset);
    return () => {
      window.removeEventListener(
        'tray-elevation-delta',
        onDelta as EventListener
      );
      window.removeEventListener('tray-elevation-reset-event', onReset);
    };
  }, [adjustFloorHeight, setFloorHeight]);
  const assignedTrackers = useAtomValue(assignedTrackerSetAtom);
  const { activePreset } = useTrackerPresets();
  const [calibrating, setCalibrating] = useState(false);
  const [chatboxSent, setChatboxSent] = useState(false);
  const hasChatboxMessage = useAtomValue(chatboxMessageAtom) !== '';

  const handleSendChatbox = () => {
    setChatboxSent(true);
    triggerChatboxStatus();
    setTimeout(() => setChatboxSent(false), 2000);
  };

  const activeAssigned = assignedTrackers.filter(
    ({ tracker }) => tracker.status === 1 || tracker.status === 2
  ).length;

  const handleCalibrate = () => {
    setCalibrating(true);
    triggerFloorCalibration();
    setTimeout(() => {
      setCalibrating(false);
    }, 1200);
  };

  const [open, setOpen] = useState(false);
  const [advancedTab, setAdvancedTab] = useState<'motion' | 'vrchat'>('motion');
  const rootRef = useRef<HTMLDivElement>(null);
  const popover = useTopBarPopover(rootRef, open, 760);
  const bar = useStatusBarMode();

  // Closes on an outside click or Esc.
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const rates = [30, 50, 60, 90] as const;

  return (
    <div
      ref={rootRef}
      className={classNames(
        'relative flex shrink-0 items-center',
        barRoot(bar)
      )}
      style={{ WebkitAppRegion: 'no-drag' } as any}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
        title={
          isStickyOnly
            ? 'Quest controls'
            : `Quest controls (${floorAnchor.floorOffset >= 0 ? '+' : ''}${(floorAnchor.floorOffset * 100).toFixed(0)}cm · ${floorAnchor.oscRate}Hz)`
        }
        aria-label="Quest controls"
        className={classNames(
          'flex cursor-pointer select-none items-center',
          bar
            ? barTrigger(bar, open)
            : 'h-8 gap-2 rounded-[10px] border border-[var(--material-border-subtle)] px-3 text-ui-xs font-medium',
          bar
            ? ''
            : open
              ? 'bg-background-10/[0.08] text-background-10'
              : 'text-background-10 hover:bg-background-10/[0.06]'
        )}
      >
        {bar === 'vr' ? (
          <StatusBarTile icon={<QuestIcon />} label="Quest" />
        ) : (
          <>
            <QuestIcon className="h-4 w-4 shrink-0" />
            <span
              className={
                bar === 'desk'
                  ? 'hidden xs:inline whitespace-nowrap'
                  : 'truncate'
              }
            >
              {bar === 'desk' ? 'Quest' : 'Quest controls'}
            </span>
            {!isStickyOnly && (
              <span
                className={classNames(
                  'tnum whitespace-nowrap text-ui-2xs text-background-30',
                  bar === 'desk' && 'hidden md:inline'
                )}
              >
                {floorAnchor.floorOffset >= 0 ? '+' : ''}
                {(floorAnchor.floorOffset * 100).toFixed(0)}cm ·{' '}
                {floorAnchor.oscRate}
                Hz
              </span>
            )}
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              className={classNames(
                'h-3.5 w-3.5 shrink-0 text-background-30 transition-transform duration-200',
                open && 'rotate-180'
              )}
            >
              <path
                d="m4 6 4 4 4-4"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Quest controls"
          className={classNames(
            'fixed z-[80] overflow-y-auto rounded-[12px] border border-[var(--material-border-primary)] bg-background-60 p-4 shadow-lg',
            barPopover(bar)
          )}
          style={popover}
        >
          <div className="grid grid-cols-[repeat(auto-fit,minmax(18rem,1fr))] gap-x-10 gap-y-4">
            <SettingGroup title="Tracking">
              {isStickyOnly ? (
                <div className="flex flex-col gap-1.5 py-2 text-ui-2xs text-background-30">
                  <p>{STICKY_ONLY_HINT}</p>
                  <p>{STICKY_ONLY_TIMEOUT_NOTE}</p>
                </div>
              ) : (
                <>
                  <SettingRow
                    label="Trackers assigned"
                    description={activePreset?.name || 'Custom Setup'}
                  >
                    <span className="tnum text-ui-xs text-background-20">
                      {activeAssigned} active · {activePreset?.targetCount || 5}{' '}
                      target
                    </span>
                  </SettingRow>

                  <SettingRow
                    label="Floor clip"
                    description={floorAnchor.isAnchored ? 'On' : 'Off'}
                  >
                    <button
                      type="button"
                      onClick={toggleFloorAnchor}
                      aria-pressed={floorAnchor.isAnchored}
                      className={ghostButton}
                    >
                      {floorAnchor.isAnchored ? 'Turn off' : 'Turn on'}
                    </button>
                    <button
                      type="button"
                      onClick={handleCalibrate}
                      disabled={calibrating}
                      className={solidButton}
                    >
                      {calibrating ? 'Done' : 'Calibrate'}
                    </button>
                  </SettingRow>

                  <SettingRow
                    stacked
                    label="Elevation"
                    value={
                      isEditingElevation ? (
                        <span className="flex items-center gap-1">
                          <input
                            ref={elevationInputRef}
                            type="text"
                            value={elevationInputVal}
                            onChange={(e) =>
                              setElevationInputVal(e.target.value)
                            }
                            onBlur={handleCommitElevation}
                            onKeyDown={handleElevationKeyDown}
                            className="w-14 rounded-[6px] border border-accent-background-20 bg-background-10/[0.08] px-1.5 py-0.5 text-center text-ui-xs tnum text-background-10 outline-none"
                            placeholder="0"
                            aria-label="Custom Elevation in centimeters"
                          />
                          <span className="text-background-30">cm</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={handleStartEditElevation}
                          className="cursor-text rounded-[6px] px-1.5 py-0.5 tnum text-background-10 transition-colors hover:bg-background-10/[0.08]"
                          title="Click to type custom elevation in cm"
                        >
                          {floorAnchor.floorOffset >= 0 ? '+' : ''}
                          {(floorAnchor.floorOffset * 100).toFixed(0)} cm
                        </button>
                      )
                    }
                  >
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => adjustFloorHeight(-1)}
                        className={stepButton}
                        title="Lower elevation by 1cm"
                        aria-label="Lower elevation by 1cm"
                      >
                        −
                      </button>
                      <Slider
                        min={-150}
                        max={200}
                        value={Math.round(floorAnchor.floorOffset * 100)}
                        onChange={(v) => setFloorHeight(v / 100)}
                        label="Floor Elevation Offset"
                      />
                      <button
                        type="button"
                        onClick={() => adjustFloorHeight(1)}
                        className={stepButton}
                        title="Raise elevation by 1cm"
                        aria-label="Raise elevation by 1cm"
                      >
                        +
                      </button>
                      {Math.round(floorAnchor.floorOffset * 100) !== 0 && (
                        <button
                          type="button"
                          onClick={() => setFloorHeight(0)}
                          className={ghostButton}
                          title="Snap floor back to exact 0cm"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </SettingRow>

                  <SettingRow label="OSC target rate">
                    <SegmentedControl
                      ariaLabel="OSC output rate"
                      value={String(floorAnchor.oscRate)}
                      onChange={(v) =>
                        setOscRate(Number(v) as (typeof rates)[number])
                      }
                      options={rates.map((r) => ({
                        value: String(r),
                        label: `${r}Hz`,
                      }))}
                    />
                  </SettingRow>
                </>
              )}
            </SettingGroup>

            <SettingGroup
              title="Advanced"
              hint={
                isStickyOnly
                  ? 'Sticky note only · trackers muted'
                  : `${Math.round(floorAnchor.correctionStrength * 100)}% correction · foot plant ${floorAnchor.footPlant ? 'on' : 'off'}`
              }
            >
              <div className="pb-2.5 pt-1">
                <SegmentedControl
                  ariaLabel="Advanced telemetry settings"
                  className="w-full [&>button]:flex-1"
                  value={advancedTab}
                  onChange={setAdvancedTab}
                  options={[
                    { value: 'motion', label: 'Motion' },
                    { value: 'vrchat', label: 'VRChat' },
                  ]}
                />
              </div>

              {advancedTab === 'motion' ? (
                isStickyOnly ? (
                  <p className="py-2 text-ui-2xs text-background-30">
                    Motion correction and foot plant are inactive in Sticky note
                    only mode.
                  </p>
                ) : (
                  <>
                    <SettingRow
                      stacked
                      label="Correction strength"
                      value={`${Math.round(floorAnchor.correctionStrength * 100)}%`}
                    >
                      <Slider
                        min={0}
                        max={100}
                        value={Math.round(floorAnchor.correctionStrength * 100)}
                        onChange={(v) => setCorrectionStrength(v / 100)}
                        label="Correction Strength"
                      />
                    </SettingRow>
                    <SettingRow
                      label="Foot plant lock"
                      description="Keeps planted feet from sliding"
                    >
                      <Toggle
                        checked={floorAnchor.footPlant}
                        onChange={setFootPlant}
                        label="Toggle Foot Plant Lock"
                      />
                    </SettingRow>
                  </>
                )
              ) : (
                <>
                  <SettingRow
                    stacked
                    label="Broadcast mode"
                    description={
                      isStickyOnly
                        ? STICKY_ONLY_HINT
                        : broadcastMode === 'full_body_sticky'
                          ? 'Trackers and chatbox sent to VRChat'
                          : 'Trackers sent to VRChat; chatbox off'
                    }
                  >
                    <SegmentedControl
                      ariaLabel="Broadcast mode"
                      className="w-full [&>button]:flex-auto [&>button]:whitespace-nowrap"
                      value={broadcastMode}
                      onChange={setBroadcastMode}
                      options={[...BROADCAST_MODE_OPTIONS]}
                    />
                  </SettingRow>
                  {broadcastMode === 'full_body_sticky' && (
                    <SettingRow
                      label="Battery status in chatbox"
                      description="Share tracker battery levels in VRChat"
                    >
                      <button
                        type="button"
                        onClick={handleSendChatbox}
                        disabled={!hasChatboxMessage}
                        className={classNames(
                          chatboxSent ? sentButton : ghostButton,
                          'disabled:cursor-not-allowed disabled:opacity-50'
                        )}
                        title="Send the current chatbox message into VRChat now"
                      >
                        {!hasChatboxMessage
                          ? 'Nothing to send'
                          : chatboxSent
                            ? '✓ Sent'
                            : 'Send now'}
                      </button>
                    </SettingRow>
                  )}
                </>
              )}
            </SettingGroup>
          </div>
        </div>
      )}
    </div>
  );
}
