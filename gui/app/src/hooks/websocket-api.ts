import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  DataFeedMessage,
  DataFeedMessageHeaderT,
  MessageBundle,
  MessageBundleT,
  PubSubHeaderT,
  PubSubUnion,
  RpcMessage,
  RpcMessageHeaderT,
} from 'solarxr-protocol';

import { Builder, ByteBuffer } from 'flatbuffers';
import { useInterval, useTimeout } from './timeout';
import { log } from '@/utils/logging';

export type TelemetryRequest =
  | { action: 'status' | 'prepareFolder' }
  | { action: 'set'; enabled: boolean };

export type TelemetryReply = {
  action: 'status' | 'set' | 'prepareFolder';
  recording: boolean;
  path: string;
  error?: string;
};

export interface WebSocketApi {
  isConnected: boolean;
  connection: WebSocket | null;
  getConnection: () => WebSocket | null;
  isFirstConnection: boolean;
  timedOut: boolean;
  reconnect: () => void;
  useRPCPacket: <T>(
    type: RpcMessage,
    callback: (packet: T, connection: WebSocket) => void
  ) => void;
  useDataFeedPacket: <T>(type: DataFeedMessage, callback: (packet: T) => void) => void;
  useTelemetryReply: (callback: (reply: TelemetryReply) => void) => void;
  sendTelemetryRequest: (request: TelemetryRequest) => void;
  sendRPCPacket: (type: RpcMessage, data: RPCPacketType) => void;
  sendDataFeedPacket: (type: DataFeedMessage, data: DataFeedPacketType) => void;
  usePubSubPacket: <T>(type: PubSubUnion, callback: (packet: T) => void) => void;
  sendPubSubPacket: (type: PubSubUnion, data: PubSubPacketType) => void;
}

export const WebSocketApiContext = createContext<WebSocketApi>(undefined as never);

export type RPCPacketType = RpcMessageHeaderT['message'];
export type PubSubPacketType = PubSubHeaderT['u'];
export type DataFeedPacketType = DataFeedMessageHeaderT['message'];

type ReceivedRPC<T> = { packet: T; connection: WebSocket };

// Calls `callback` for every `type` event on `target`. The latest callback is kept in a ref, so
// callers passing a new inline function each render don't unsubscribe and resubscribe each time.
function usePacketListener<T>(
  target: EventTarget,
  type: string,
  callback: (packet: T) => void
) {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  }, [callback]);

  useEffect(() => {
    const onEvent = (event: CustomEventInit) => saved.current(event.detail);
    target.addEventListener(type, onEvent);
    return () => target.removeEventListener(type, onEvent);
  }, [target, type]);
}

export function useProvideWebsocketApi(): WebSocketApi {
  const webSocketRef = useRef<WebSocket | null>(null);
  const rpclistenerRef = useRef<EventTarget>(new EventTarget());
  const pubsublistenerRef = useRef<EventTarget>(new EventTarget());
  const telemetryListenerRef = useRef<EventTarget>(new EventTarget());
  const datafeedlistenerRef = useRef<EventTarget>(new EventTarget());
  const [isFirstConnection, setFirstConnection] = useState(true);
  const [timedOut, setTimedOut] = useState(false);
  const [connection, setConnection] = useState<WebSocket | null>(null);
  const isConnected = connection !== null;
  const getConnection = useCallback(() => {
    const socket = webSocketRef.current;
    return socket?.readyState === WebSocket.OPEN ? socket : null;
  }, []);

  const urlParams = new URLSearchParams(window.location.search);
  const targetIp = urlParams.get('ip') ?? 'localhost';
  const targetPort = urlParams.get('port') ?? '21110';

  useInterval(() => {
    if (webSocketRef.current && !isConnected) {
      log('Attempting to reconnect');
      reconnect();
    }
  }, 3000);

  const onConnected = (event: Event) => {
    if (event.currentTarget !== webSocketRef.current) return;
    setFirstConnection(false);
    setTimedOut(false);
    setConnection(webSocketRef.current);
  };

  const onConnectionClose = (event: Event) => {
    if (event.currentTarget === webSocketRef.current) setConnection(null);
  };

  const onMessage = (event: MessageEvent) => {
    const source = webSocketRef.current;
    if (!source || event.currentTarget !== source) return;
    if (typeof event.data === 'string') {
      try {
        const reply = JSON.parse(event.data);
        if (
          reply?.type === 'telemetry' &&
          ['status', 'set', 'prepareFolder'].includes(reply.action) &&
          typeof reply.recording === 'boolean' &&
          typeof reply.path === 'string' &&
          (reply.error === undefined || typeof reply.error === 'string')
        ) {
          telemetryListenerRef.current.dispatchEvent(
            new CustomEvent('telemetry', { detail: reply })
          );
        }
      } catch {
        // Other clients can use text messages on the same socket.
      }
      return;
    }
    if (!(event.data instanceof ArrayBuffer)) return;
    const fbb = new ByteBuffer(new Uint8Array(event.data));

    const message = MessageBundle.getRootAsMessageBundle(fbb).unpack();

    message.rpcMsgs.forEach((rpcHeader) => {
      rpclistenerRef.current?.dispatchEvent(
        new CustomEvent(RpcMessage[rpcHeader.messageType], {
          detail: { packet: rpcHeader.message, connection: source },
        })
      );
    });

    message.dataFeedMsgs.forEach((datafeedHeader) => {
      datafeedlistenerRef.current?.dispatchEvent(
        new CustomEvent(DataFeedMessage[datafeedHeader.messageType], {
          detail: datafeedHeader.message,
        })
      );
    });

    message.pubSubMsgs.forEach((pubSubHeader) => {
      pubsublistenerRef.current?.dispatchEvent(
        new CustomEvent(PubSubUnion[pubSubHeader.uType], {
          detail: pubSubHeader.u,
        })
      );
    });
  };

  const sendRPCPacket = useCallback((type: RpcMessage, data: RPCPacketType): void => {
    if (webSocketRef?.current?.readyState !== WebSocket.OPEN) return;
    const fbb = new Builder(1);

    const message = new MessageBundleT();

    const rpcHeader = new RpcMessageHeaderT();
    rpcHeader.messageType = type;
    rpcHeader.message = data;

    message.rpcMsgs = [rpcHeader];
    fbb.finish(message.pack(fbb));

    webSocketRef.current.send(fbb.asUint8Array());
  }, []);

  const sendDataFeedPacket = (
    type: DataFeedMessage,
    data: DataFeedPacketType
  ): void => {
    if (webSocketRef?.current?.readyState !== WebSocket.OPEN) return;
    const fbb = new Builder(1);

    const message = new MessageBundleT();

    const datafeedHeader = new DataFeedMessageHeaderT();
    datafeedHeader.messageType = type;
    datafeedHeader.message = data;

    message.dataFeedMsgs = [datafeedHeader];
    fbb.finish(message.pack(fbb));

    webSocketRef.current.send(fbb.asUint8Array());
  };

  const sendPubSubPacket = (type: PubSubUnion, data: PubSubPacketType): void => {
    if (webSocketRef?.current?.readyState !== WebSocket.OPEN) return;
    const fbb = new Builder(1);

    const message = new MessageBundleT();

    const pubSubHeader = new PubSubHeaderT();
    pubSubHeader.uType = type;
    pubSubHeader.u = data;

    message.pubSubMsgs = [pubSubHeader];
    fbb.finish(message.pack(fbb));

    webSocketRef.current.send(fbb.asUint8Array());
  };

  const connect = () => {
    webSocketRef.current = new WebSocket(`ws://${targetIp}:${targetPort}`);
    // Decode binary packets synchronously, preserving arrival order without Blob copies.
    webSocketRef.current.binaryType = 'arraybuffer';

    // Connection opened
    webSocketRef.current.addEventListener('open', onConnected);
    webSocketRef.current.addEventListener('close', onConnectionClose);
    webSocketRef.current.addEventListener('message', onMessage);
  };

  const disconnect = () => {
    if (!webSocketRef.current) return;

    webSocketRef.current.removeEventListener('open', onConnected);
    webSocketRef.current.removeEventListener('close', onConnectionClose);
    webSocketRef.current.removeEventListener('message', onMessage);
    webSocketRef.current.close();
    webSocketRef.current = null;
    setConnection(null);
  };

  const reconnect = () => {
    disconnect();
    connect();
  };

  useTimeout(() => {
    if (!isConnected && isFirstConnection) {
      setTimedOut(true);
    }
  }, 10_000); // Show the user that the server timed out if no connection after 10s

  useEffect(() => {
    connect();
    return () => {
      disconnect();
    };
  }, []);

  const sendTelemetryRequest = useRef((request: TelemetryRequest) => {
    if (webSocketRef.current?.readyState === WebSocket.OPEN) {
      webSocketRef.current.send(JSON.stringify({ type: 'telemetry', ...request }));
    }
  }).current;

  return {
    isConnected,
    connection,
    getConnection,
    isFirstConnection,
    timedOut,
    reconnect,
    useDataFeedPacket: <T>(type: DataFeedMessage, callback: (packet: T) => void) =>
      usePacketListener(datafeedlistenerRef.current, DataFeedMessage[type], callback),
    useRPCPacket: <T>(
      type: RpcMessage,
      callback: (packet: T, connection: WebSocket) => void
    ) =>
      usePacketListener<ReceivedRPC<T>>(
        rpclistenerRef.current,
        RpcMessage[type],
        (event) => callback(event.packet, event.connection)
      ),
    usePubSubPacket: <T>(type: PubSubUnion, callback: (packet: T) => void) =>
      usePacketListener(pubsublistenerRef.current, PubSubUnion[type], callback),
    useTelemetryReply: (callback) =>
      usePacketListener(telemetryListenerRef.current, 'telemetry', callback),
    sendTelemetryRequest,
    sendRPCPacket,
    sendDataFeedPacket,
    sendPubSubPacket,
  };
}

export function useWebsocketAPI(): WebSocketApi {
  const context = useContext<WebSocketApi>(WebSocketApiContext);
  if (!context) {
    throw new Error('useWebsocketAPI must be within a WebSocketApi Provider');
  }
  return context;
}
