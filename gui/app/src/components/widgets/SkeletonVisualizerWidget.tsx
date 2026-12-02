import { Suspense, lazy, useEffect, useState } from 'react';
import classNames from 'classnames';
import { useLocalization } from '@fluent/react';
import { ErrorBoundary } from 'react-error-boundary';
import { Typography } from '@/components/commons/Typography';
import { useConfig } from '@/hooks/config';
import { EyeIcon } from '@/components/commons/icon/EyeIcon';
import type {
  PreviewContext,
  SkeletonPreviewView,
} from './SkeletonVisualizerCanvas';

export type { PreviewContext, SkeletonPreviewView };

const SkeletonVisualizer = lazy(() => import('./SkeletonVisualizerCanvas'));

export function SkeletonVisualizerWidget({
  onInit,
  disabled = false,
  toggleDisabled,
}: {
  onInit?: (context: PreviewContext) => void;
  disabled?: boolean;
  toggleDisabled?: () => void;
}) {
  const { l10n } = useLocalization();
  const [error, setError] = useState(false);
  // Starts in the hidden pose even when mounted enabled, so opening the view slides it in too. Two frames give the browser
  // time to paint the hidden pose before the visible one, which is what makes the transition run.
  const [entered, setEntered] = useState(false);
  const { config } = useConfig();
  const performanceMode = !!config?.performanceMode;
  useEffect(() => {
    if (performanceMode) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [performanceMode]);
  const hidden = disabled || (!performanceMode && !entered);

  return (
    <div className={classNames('w-full h-full relative')}>
      <div
        // Enabling or opening slides the skeleton up into place and un-blurs it, on an ease-in-out curve, rather than snapping in.
        className={classNames(
          'skeleton-slide w-full h-full transition-[transform,opacity,filter] duration-500 ease-[cubic-bezier(0.65,0,0.35,1)]',
          hidden
            ? 'blur opacity-60 translate-y-4 scale-[0.98]'
            : 'opacity-100 translate-y-0 scale-100'
        )}
      >
        <ErrorBoundary onError={() => setError(true)} fallback={<></>}>
          <Suspense
            fallback={
              <div className="w-full h-full bg-background-80/40 rounded-lg animate-pulse" />
            }
          >
            <SkeletonVisualizer onInit={onInit} disabled={disabled} />
          </Suspense>
        </ErrorBoundary>
      </div>
      <div
        className={classNames(
          'absolute h-full w-full top-0 flex items-center justify-center transition-opacity duration-300',
          { 'opacity-0 pointer-events-none': !disabled || error }
        )}
      >
        <div
          className={classNames(
            'bg-background-90 rounded-lg p-2 px-3 flex gap-2 items-center',
            {
              'hover:bg-background-60 cursor-pointer': !!toggleDisabled,
              'cursor-not-allowed': !toggleDisabled,
            }
          )}
          onClick={() => toggleDisabled?.()}
        >
          <EyeIcon closed width={20} />
          <Typography id="preview-disabled_render" />
        </div>
      </div>
      <div
        className={classNames(
          'absolute h-full w-full top-0 flex items-center justify-center transition-opacity duration-300',
          { 'opacity-0 pointer-events-none': !error }
        )}
      >
        <div className="bg-background-90 rounded-lg p-2 px-3 flex gap-2 items-center">
          <Typography color="primary" textAlign="text-center">
            {l10n.getString('tips-failed_webgl')}
          </Typography>
        </div>
      </div>
    </div>
  );
}
