import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as broadcastMode from '../src/utils/broadcast-mode.ts';
import * as settingsSession from '../src/utils/settings-session.ts';
import * as skeletonHeight from '../src/utils/skeleton-height.ts';

const require = createRequire(import.meta.url);
const protocol = require('solarxr-protocol');

test('dropdown keeps its scroll during close and restores the active item on open', () => {
  const source = readFileSync(
    new URL('../src/components/commons/Dropdown.tsx', import.meta.url),
    'utf8'
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const list = {
    scrollTop: 0,
    children: [
      { scrollIntoView: () => { list.scrollTop = 0; } },
      { scrollIntoView: () => {
        assert.equal(list.scrollTop, 0);
        list.scrollTop = 140;
      } },
    ],
  };
  let renderList!: (props: object) => void;
  let effectIndex = 0;
  const deps: unknown[][] = [];
  const effects: (() => void)[] = [];
  const registerEffect = (effect: () => void, nextDeps: unknown[]) => {
    const previousDeps = deps[effectIndex];
    deps[effectIndex++] = nextDeps;
    if (!previousDeps || nextDeps.some((dep, i) => dep !== previousDeps[i])) {
      effects.push(effect);
    }
  };
  const mocks: Record<string, unknown> = {
    react: {
      forwardRef: (render: typeof renderList) => { renderList = render; },
      useRef: () => ({ current: list }),
      useEffect: registerEffect,
      useLayoutEffect: registerEffect,
    },
    'react/jsx-runtime': { jsx: () => {}, jsxs: () => {} },
    classnames: { default: () => '' },
  };
  runInNewContext(outputText, {
    exports: {},
    require: (name: string) => mocks[name] ?? {},
  });
  const render = (isOpen: boolean, value = '', innerFocusValue: string | null = null) => {
    effectIndex = 0;
    renderList({
      isOpen,
      value,
      innerFocusValue,
      items: [{ value: 'first' }, { value: 'last' }],
    });
    effects.splice(0).forEach((effect) => effect());
  };

  render(true, 'last');
  assert.equal(list.scrollTop, 140);
  list.scrollTop = 75;
  render(false, 'last');
  assert.equal(list.scrollTop, 75);
  render(true);
  assert.equal(list.scrollTop, 0);
  render(true, '', 'last');
  assert.equal(list.scrollTop, 140);
  render(false, 'last');
  render(true, 'last', 'first');
  assert.equal(list.scrollTop, 0);
  render(false);
  render(true, 'first');
  list.scrollTop = 75;
  render(true, 'first', 'first');
  assert.equal(list.scrollTop, 0);
});

// Execute production hooks with controlled platform boundaries, without a browser.
function loadHook(file: string, mocks: Record<string, unknown>, globals = {}) {
  const source = readFileSync(
    new URL(`../src/hooks/${file}.ts`, import.meta.url),
    'utf8'
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require: (name: string) => mocks[name] ?? require(name),
    ...globals,
  });
  return exports as any;
}

test('feed configuration is reused until the rate changes; masks and rates stay intact', () => {
  const config = {
    debug: false,
    devSettings: { fastDataFeed: false },
    performanceMode: false,
    fastPreviewRefresh: false,
  };
  const loadFeedHooks = () => {
    let previousDeps: unknown[] = [];
    let memo: any;
    return loadHook('datafeed-config', {
      react: {
        useMemo: (factory: () => unknown, deps: unknown[]) => {
          if (deps.some((dep, i) => dep !== previousDeps[i])) {
            memo = factory();
            previousDeps = deps;
          }
          return memo;
        },
      },
      './config': { useConfig: () => ({ config }) },
    });
  };
  const { useDataFeedConfig } = loadFeedHooks();
  const { useBonesDataFeedConfig } = loadFeedHooks();
  const regular = useDataFeedConfig();
  assert.equal(regular.feedMaxTps, 10);
  assert.equal(regular.dataFeedConfig.minimumTimeSinceLast, 100);
  assert.equal(regular.dataFeedConfig.dataMask.trackerData.rotation, true);
  // Detail-only fields stay off until a screen that shows them asks (or debug is on).
  assert.equal(regular.dataFeedConfig.dataMask.trackerData.rawMagneticVector, false);
  assert.equal(useDataFeedConfig(), regular);
  const detail = useDataFeedConfig(false, true);
  assert.equal(detail.dataFeedConfig.dataMask.trackerData.rawMagneticVector, true);
  assert.equal(detail.dataFeedConfig.dataMask.trackerData.filterHealth, true);
  assert.equal(useDataFeedConfig().dataFeedConfig.stayAlignedPoseMask, false);
  config.debug = true;
  config.devSettings.fastDataFeed = true;
  assert.equal(useDataFeedConfig().feedMaxTps, 90);
  assert.notEqual(useDataFeedConfig(), regular);
  config.debug = false;
  const bones = useBonesDataFeedConfig();
  assert.equal(bones.minimumTimeSinceLast, 25);
  assert.equal(bones.boneMask, true);
  assert.equal(useBonesDataFeedConfig(), bones);
  config.debug = true;
  assert.equal(useBonesDataFeedConfig().minimumTimeSinceLast, 1000 / 90);

  config.performanceMode = true;
  assert.equal(useDataFeedConfig(true).feedMaxTps, 10);
  assert.equal(useBonesDataFeedConfig().minimumTimeSinceLast, 100);

  config.fastPreviewRefresh = true;
  assert.equal(useDataFeedConfig().feedMaxTps, 10);
  assert.equal(useDataFeedConfig(true).feedMaxTps, 30);
  assert.equal(useBonesDataFeedConfig().minimumTimeSinceLast, 25);

  config.performanceMode = false;
  assert.equal(useDataFeedConfig(true).feedMaxTps, 90);
  assert.equal(useBonesDataFeedConfig().minimumTimeSinceLast, 1000 / 90);
});

test('WebSocket decodes binary packets, identifies the RPC source and cleans up', () => {
  const cleanups: (() => void)[] = [];
  const sockets: FakeSocket[] = [];
  class FakeSocket extends EventTarget {
    binaryType = 'blob';
    closed = false;
    constructor() {
      super();
      sockets.push(this);
    }
    close() {
      this.closed = true;
    }
  }
  const hooks = loadHook(
    'websocket-api',
    {
      react: {
        createContext: () => ({}),
        useRef: (current: unknown) => ({ current }),
        useCallback: (callback: unknown) => callback,
        useState: (value: unknown) => [value, () => {}],
        useEffect: (effect: () => (() => void) | undefined) => {
          const cleanup = effect();
          if (cleanup) cleanups.push(cleanup);
        },
      },
      './timeout': { useInterval: () => {}, useTimeout: () => {} },
      '@/utils/logging': { log: () => {} },
    },
    {
      WebSocket: FakeSocket,
      EventTarget,
      CustomEvent,
      ArrayBuffer,
      Uint8Array,
      URLSearchParams,
      window: { location: { search: '' } },
    }
  );
  const api = hooks.useProvideWebsocketApi();
  const received: number[] = [];
  api.useDataFeedPacket(protocol.DataFeedMessage.DataFeedUpdate, (packet: any) =>
    received.push(packet.index)
  );
  assert.equal(sockets[0].binaryType, 'arraybuffer');
  for (const index of [0, 1, 0]) {
    const update = new protocol.DataFeedUpdateT();
    update.index = index;
    const header = new protocol.DataFeedMessageHeaderT();
    header.messageType = protocol.DataFeedMessage.DataFeedUpdate;
    header.message = update;
    const bundle = new protocol.MessageBundleT();
    bundle.dataFeedMsgs = [header];
    const builder = new (require('flatbuffers').Builder)(256);
    builder.finish(bundle.pack(builder));
    sockets[0].dispatchEvent(
      new MessageEvent('message', { data: builder.asUint8Array().slice().buffer })
    );
  }
  assert.deepEqual(received, [0, 1, 0]);

  const rpcSources: FakeSocket[] = [];
  api.useRPCPacket(protocol.RpcMessage.SettingsResponse, (_: unknown, source: FakeSocket) =>
    rpcSources.push(source)
  );
  const header = new protocol.RpcMessageHeaderT();
  header.messageType = protocol.RpcMessage.SettingsResponse;
  header.message = new protocol.SettingsResponseT();
  const bundle = new protocol.MessageBundleT();
  bundle.rpcMsgs = [header];
  const builder = new (require('flatbuffers').Builder)(256);
  builder.finish(bundle.pack(builder));
  const reply = () => new MessageEvent('message', { data: builder.asUint8Array().slice().buffer });
  sockets[0].dispatchEvent(reply());
  api.reconnect();
  sockets[0].dispatchEvent(reply());
  sockets[1].dispatchEvent(reply());
  assert.deepEqual(rpcSources, [sockets[0], sockets[1]]);

  sockets[1].dispatchEvent(new MessageEvent('message', { data: 'ignore text frames' }));
  assert.equal(received.length, 3);
  cleanups.reverse().forEach((cleanup) => cleanup());
  assert.equal(sockets[0].closed, true);
  assert.equal(sockets[1].closed, true);
});

function setupOperatingMode() {
  const store = require('jotai').createStore();
  const sent: { type: number; data: any }[] = [];
  let liveConnection: object | null = null;
  let receiveSettings: (packet: unknown, source: object) => void;
  let cleanup: (() => void) | undefined;
  const api = {
    connection: liveConnection as object | null,
    getConnection: () => liveConnection,
    sendRPCPacket: (type: number, data: unknown) => sent.push({ type, data }),
    useRPCPacket: (_: number, listener: typeof receiveSettings) => {
      receiveSettings = listener;
    },
  };
  const hooks = loadHook(
    'operating-mode',
    {
      jotai: {
        ...require('jotai'),
        useStore: () => store,
        useAtomValue: (atom: any) => store.get(atom),
        useAtom: (atom: any) => [
          store.get(atom),
          (update: unknown) => store.set(atom, update),
        ],
      },
      react: {
        useCallback: (callback: unknown) => callback,
        useEffect: (effect: () => (() => void) | undefined) => {
          cleanup = effect();
        },
        useMemo: (factory: () => unknown) => factory(),
      },
      './websocket-api': { useWebsocketAPI: () => api },
      '@/store/app-store': {},
      '@/utils/broadcast-mode': broadcastMode,
      '@/utils/settings-session': settingsSession,
      '@/utils/skeleton-height': skeletonHeight,
    },
    { localStorage: { getItem: () => null, setItem: () => {} } }
  );
  return {
    hooks,
    sent,
    setLiveConnection(connection: object | null) {
      liveConnection = connection;
    },
    renderSync() {
      cleanup?.();
      api.connection = liveConnection;
      hooks.useOperatingModeSettingsSync(api);
    },
    reply(source: object, battery?: boolean) {
      receiveSettings(
        { modelSettings: { toggles: { footPlant: true }, skeletonHeight: { chatboxEnabled: battery } } },
        source
      );
    },
    dispose: () => cleanup?.(),
  };
}

test('reconnect discards pending edits, ignores old replies and blocks chatbox sends until ready', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { hooks, sent, setLiveConnection, renderSync, reply, dispose } =
    setupOperatingMode();
  t.after(dispose);
  const first = {};
  const second = {};
  setLiveConnection(first);
  renderSync();
  reply(first);
  const firstMode = hooks.useOperatingMode();
  firstMode.setChatboxEnabled(true);
  firstMode.setFootPlant(false);
  assert.equal(hooks.useOperatingMode().floorAnchor.chatboxEnabled, true);

  const sentBeforeReconnect = sent.length;
  setLiveConnection(null);
  assert.equal(firstMode.sendChatboxCustomMessage('old battery message'), false);
  assert.equal(sent.length, sentBeforeReconnect);
  renderSync();
  setLiveConnection(second);
  renderSync();

  const secondMode = hooks.useOperatingMode();
  reply(first, true);
  assert.equal(hooks.useChatboxSettingsStatus(), 'waiting');
  assert.equal(secondMode.sendChatboxCustomMessage('🔋 Chest:87%'), false);
  assert.equal(secondMode.sendChatboxCustomMessage('one-off'), false);
  assert.deepEqual(sent.slice(sentBeforeReconnect).map(({ type }) => type), [
    protocol.RpcMessage.SettingsRequest,
  ]);

  reply(second);
  const synced = hooks.useOperatingMode();
  assert.equal(hooks.useChatboxSettingsStatus(), 'ready');
  assert.equal(synced.floorAnchor.chatboxEnabled, false);
  assert.equal(synced.floorAnchor.footPlant, true);
  assert.equal(sent.length, sentBeforeReconnect + 1);
  assert.equal(firstMode.sendChatboxCustomMessage('old battery message'), false);
  assert.equal(synced.sendChatboxCustomMessage('one-off'), true);
  assert.equal(sent.at(-1)?.data.modelSettings.skeletonHeight.chatboxMessage, 'one-off');
});

test('settings retry at 2, 4 and 8 seconds, surface failure and accept a late current reply', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { hooks, sent, setLiveConnection, renderSync, reply, dispose } =
    setupOperatingMode();
  t.after(dispose);
  const connection = {};
  setLiveConnection(connection);
  renderSync();

  assert.equal(sent.length, 1);
  for (const [index, delay] of [2000, 4000, 8000].entries()) {
    t.mock.timers.tick(delay - 1);
    assert.equal(sent.length, index + 1);
    t.mock.timers.tick(1);
    assert.equal(sent.length, index + 2);
  }
  t.mock.timers.tick(7999);
  assert.equal(hooks.useChatboxSettingsStatus(), 'waiting');
  t.mock.timers.tick(1);
  assert.equal(hooks.useChatboxSettingsStatus(), 'failed');
  assert.equal(hooks.useOperatingMode().sendChatboxCustomMessage('one-off'), false);
  t.mock.timers.tick(60_000);
  assert.deepEqual(sent.map(({ type }) => type), Array(4).fill(protocol.RpcMessage.SettingsRequest));

  reply(connection);
  assert.equal(hooks.useChatboxSettingsStatus(), 'ready');
});
