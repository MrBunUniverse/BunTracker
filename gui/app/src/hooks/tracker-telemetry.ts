import { useEffect, useState } from 'react';
import { useWebsocketAPI, type TelemetryReply } from './websocket-api';

export function useTrackerTelemetry(openPath: (path: string) => Promise<void>) {
  const { isConnected, sendTelemetryRequest, useTelemetryReply } = useWebsocketAPI();
  const [status, setStatus] = useState<TelemetryReply | null>(null);
  const [pending, setPending] = useState<'set' | 'prepareFolder' | null>(null);
  const [statusTimedOut, setStatusTimedOut] = useState(false);
  const [operationError, setOperationError] = useState<string>();

  useTelemetryReply((reply) => {
    setStatus(reply);
    if (reply.action === 'status') return;

    setPending(null);
    setOperationError(reply.error);
    if (reply.action === 'prepareFolder' && !reply.error) {
      void openPath(reply.path).catch(() => {
        setOperationError(
          'The desktop app could not open this folder. Open the server path shown below.'
        );
      });
    }
  });

  useEffect(() => {
    if (!isConnected) {
      setStatus(null);
      setPending(null);
      setOperationError(undefined);
      setStatusTimedOut(false);
      return;
    }

    const requestStatus = () => sendTelemetryRequest({ action: 'status' });
    requestStatus();
    const interval = window.setInterval(requestStatus, 2000);
    const timeout = window.setTimeout(() => setStatusTimedOut(true), 5000);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [isConnected, sendTelemetryRequest]);

  useEffect(() => {
    if (!pending) return;
    const timeout = window.setTimeout(() => {
      setPending(null);
      setOperationError('The server did not respond to the telemetry request.');
    }, 5000);
    return () => window.clearTimeout(timeout);
  }, [pending]);

  return {
    available: isConnected && status !== null,
    recording: isConnected && status?.recording === true,
    path: isConnected ? status?.path : undefined,
    pending,
    error:
      operationError ??
      status?.error ??
      (!isConnected
        ? 'Connect to the tracking server to record telemetry.'
        : statusTimedOut && !status
          ? 'The server did not report telemetry status.'
          : undefined),
    setRecording(enabled: boolean) {
      setOperationError(undefined);
      setPending('set');
      sendTelemetryRequest({ action: 'set', enabled });
    },
    openFolder() {
      setOperationError(undefined);
      setPending('prepareFolder');
      sendTelemetryRequest({ action: 'prepareFolder' });
    },
  };
}
