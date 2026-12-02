import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import { TrackerDataT, TrackerStatus } from 'solarxr-protocol';
import { useTracker } from '@/hooks/tracker';
import { Typography } from '@/components/commons/Typography';
import { formatVector3 } from '@/utils/formatting';
import { Button } from '@/components/commons/Button';
import { useLocalization } from '@fluent/react';
import { ErrorBoundary } from 'react-error-boundary';
import { StayAlignedInfo } from '@/components/stay-aligned/StayAlignedInfo';
import { useAtomValue } from 'jotai';
import { demoModeAtom } from '@/store/demo-trackers';

const IMUVisualizerCanvas = lazy(() => import('./IMUVisualizerCanvas'));

export function CardIMUVisualizer({
  tracker,
  height = 100,
}: {
  tracker: TrackerDataT;
  height?: number;
}) {
  const isDemo = useAtomValue(demoModeAtom);
  const isExtension = useMemo(
    () => (tracker.trackerId?.trackerNum ?? 0) > 0,
    [tracker]
  );

  const isDisconnected = tracker.status === TrackerStatus.DISCONNECTED;
  const isDead =
    (tracker as any).device?.hardwareStatus?.batteryPctEstimate === 0 &&
    !isDisconnected;
  const animateDemo = isDemo && !isDisconnected && !isDead;

  const phase = useMemo(() => {
    const id = Number(tracker.trackerId?.deviceId?.id ?? 1);
    const trackerNum = Number(tracker.trackerId?.trackerNum ?? 0);
    return id * 1.35 + trackerNum * 2.1;
  }, [tracker.trackerId?.deviceId?.id, tracker.trackerId?.trackerNum]);

  const quat = useMemo(
    () =>
      tracker?.rotationIdentityAdjusted ||
      tracker?.rotation || { x: 0, y: 0, z: 0, w: 1 },
    [tracker?.rotationIdentityAdjusted, tracker?.rotation]
  );

  const vec = useMemo(
    () =>
      tracker?.linearAcceleration ||
      tracker?.rawAcceleration || { x: 0, y: 0, z: 0 },
    [tracker?.linearAcceleration, tracker?.rawAcceleration]
  );

  const mag = useMemo(
    () => tracker?.rawMagneticVector || { x: 0, y: 0, z: 0 },
    [tracker?.rawMagneticVector]
  );

  const model = useMemo(
    () => (isExtension ? '/models/extension.gltf' : '/models/tracker.gltf'),
    [isExtension]
  );

  return (
    <ErrorBoundary
      fallback={
        <div className="text-ui-2xs text-background-30 select-none">
          3D Preview unavailable
        </div>
      }
    >
      <Suspense
        fallback={
          <div
            style={{ height }}
            className="w-full rounded-lg bg-background-80/40 animate-pulse"
          />
        }
      >
        <IMUVisualizerCanvas
          quat={quat}
          vec={vec}
          mag={mag}
          model={model}
          height={height}
          animateDemo={animateDemo}
          demoPhase={phase}
        />
      </Suspense>
    </ErrorBoundary>
  );
}

export function IMUVisualizerWidget({ tracker }: { tracker: TrackerDataT }) {
  const { l10n } = useLocalization();
  const [enabled, setEnabled] = useState(true);
  const [isTrackingDataCollapsed, setIsTrackingDataCollapsed] = useState(() => {
    return (
      localStorage.getItem('slimevr-tracker-trackingdata-collapsed') === 'true'
    );
  });
  const isDemo = useAtomValue(demoModeAtom);
  const isExtension = useMemo(
    () => (tracker.trackerId?.trackerNum ?? 0) > 0,
    [tracker]
  );

  const isDisconnected = tracker.status === TrackerStatus.DISCONNECTED;
  const isDead =
    (tracker as any).device?.hardwareStatus?.batteryPctEstimate === 0 &&
    !isDisconnected;
  const animateDemo = isDemo && !isDisconnected && !isDead;

  const phase = useMemo(() => {
    const id = Number(tracker.trackerId?.deviceId?.id ?? 1);
    const trackerNum = Number(tracker.trackerId?.trackerNum ?? 0);
    return id * 1.35 + trackerNum * 2.1;
  }, [tracker.trackerId?.deviceId?.id, tracker.trackerId?.trackerNum]);

  useEffect(() => {
    const state = localStorage.getItem('modelPreview');
    if (state) setEnabled(state === 'true');
  }, []);

  const { useRawRotationEulerDegrees, useIdentAdjRotationEulerDegrees } =
    useTracker(tracker);

  const rotationRaw = useRawRotationEulerDegrees();
  const rotationIdent = useIdentAdjRotationEulerDegrees() || rotationRaw;

  const quat = useMemo(
    () =>
      tracker?.rotationIdentityAdjusted ||
      tracker?.rotation || { x: 0, y: 0, z: 0, w: 1 },
    [tracker?.rotationIdentityAdjusted, tracker?.rotation]
  );

  const vec = useMemo(
    () =>
      tracker?.linearAcceleration ||
      tracker?.rawAcceleration || { x: 0, y: 0, z: 0 },
    [tracker?.linearAcceleration, tracker?.rawAcceleration]
  );

  const mag = useMemo(
    () => tracker?.rawMagneticVector || { x: 0, y: 0, z: 0 },
    [tracker?.rawMagneticVector]
  );

  const model = useMemo(
    () => (isExtension ? '/models/extension.gltf' : '/models/tracker.gltf'),
    [isExtension]
  );

  return (
    <div className="relative flex flex-col gap-3 p-5 sm:p-6 rounded-[24px] bg-background-70/70 dark:bg-background-10/[0.02] border border-background-50/50 dark:border-background-10/[0.08] shadow-xl">
      <div
        className="flex items-center justify-between cursor-pointer select-none py-0.5"
        onClick={() => {
          setIsTrackingDataCollapsed(!isTrackingDataCollapsed);
          localStorage.setItem(
            'slimevr-tracker-trackingdata-collapsed',
            String(!isTrackingDataCollapsed)
          );
        }}
      >
        <Typography variant="section-title">
          {l10n.getString('widget-imu_visualizer')}
        </Typography>
        <button
          type="button"
          className="text-background-30 hover:text-background-10 transition-colors p-0.5 rounded cursor-pointer"
          aria-label={
            isTrackingDataCollapsed
              ? 'Expand Tracking Data'
              : 'Collapse Tracking Data'
          }
        >
          <svg
            className={classNames(
              'w-4 h-4 transition-transform duration-200',
              isTrackingDataCollapsed ? '-rotate-90' : 'rotate-0'
            )}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      </div>

      {!isTrackingDataCollapsed && (
        <>
          {tracker.position && (
            <div className="flex justify-between">
              <Typography>
                {l10n.getString('widget-imu_visualizer-position')}
              </Typography>
              <Typography>{formatVector3(tracker.position, 2)}</Typography>
            </div>
          )}

          <div className="flex justify-between">
            <Typography>
              {l10n.getString('widget-imu_visualizer-rotation_raw')}
            </Typography>
            <Typography>{formatVector3(rotationRaw, 2)}</Typography>
          </div>

          <div className="flex justify-between">
            <Typography>
              {l10n.getString('widget-imu_visualizer-rotation_preview')}
            </Typography>
            <Typography>{formatVector3(rotationIdent, 2)}</Typography>
          </div>

          {tracker.linearAcceleration && (
            <div className="flex justify-between">
              <Typography>
                {l10n.getString('widget-imu_visualizer-acceleration')}
              </Typography>
              <Typography>
                {formatVector3(tracker.linearAcceleration, 1)}
              </Typography>
            </div>
          )}

          {tracker.rawMagneticVector && (
            <div className="flex justify-between">
              <Typography>
                {l10n.getString('tracker-infos-magnetometer')}
              </Typography>
              <Typography>
                {formatVector3(tracker.rawMagneticVector, 1)}
              </Typography>
            </div>
          )}

          {!!tracker.stayAligned && (
            <div className="flex justify-between">
              <Typography>
                {l10n.getString('widget-imu_visualizer-stay_aligned')}
              </Typography>
              <StayAlignedInfo color="primary" tracker={tracker} />
            </div>
          )}

          {!enabled && (
            <Button
              variant="secondary"
              onClick={() => {
                setEnabled(true);
                localStorage.setItem('modelPreview', 'true');
              }}
            >
              {l10n.getString('widget-imu_visualizer-preview')}
            </Button>
          )}
          {enabled && (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setEnabled(false);
                  localStorage.setItem('modelPreview', 'false');
                }}
              >
                {l10n.getString('widget-imu_visualizer-hide')}
              </Button>
              <ErrorBoundary
                fallback={
                  <Typography color="primary" textAlign="text-center">
                    {l10n.getString('tips-failed_webgl')}
                  </Typography>
                }
              >
                <Suspense
                  fallback={
                    <div className="w-full h-[200px] rounded-lg bg-background-80/40 animate-pulse" />
                  }
                >
                  <IMUVisualizerCanvas
                    quat={quat}
                    vec={vec}
                    mag={mag}
                    model={model}
                    animateDemo={animateDemo}
                    demoPhase={phase}
                  />
                </Suspense>
              </ErrorBoundary>
            </>
          )}
        </>
      )}
    </div>
  );
}
