/**
 * EmberCore 生命周期与订阅编排。
 *
 * core 快照、索引和已打开文档分别发布到对应 store；
 * 切库时在这里集中执行退订、代际递增、显式 reset/hydrate。
 */
import { create } from 'zustand';
import type { CoreStatus } from '../../core/core';
import type { EmberIpcError } from '../../core/errors';
import type { CoreEvent, EventBus } from '../../core/events';
import type { Unsubscribe } from '../../core/ports';
import { createIndex } from '../../core/vault-index';
import type { VaultConstantsDto, VaultIdentityDto } from '../../types/ipc';
import { createCanvasEngineRegistry } from '../canvas/registry';
import { pushNotice } from './notice-store';
import { useLibraryDataStore } from './library-data-store';
import { useCanvasSessionStore } from './canvas-session-store';
import { useDocSessionStore } from './doc-session-store';
import { linkIndexNeedsReset, useVaultIndexStore } from './vault-index-store';
import { coreRuntime } from './core-runtime';

/** core 一次性事件桥：仅错误进入常驻通知，ready/disposed 不产生 UI 噪声。 */
export function bridgeCoreEvents(
  events: Pick<EventBus<CoreEvent>, 'subscribe'>,
  push: (message: string, tone: 'error') => void,
): Unsubscribe {
  return events.subscribe((event) => {
    switch (event.type) {
      case 'core:error':
        push(`${event.error.code}: ${event.error.message}`, 'error');
        break;
      case 'core:ready':
      case 'core:disposed':
        break;
    }
  });
}

interface SubscriptionRuntime {
  readonly offs: Unsubscribe[];
  bridgeOff: Unsubscribe | null;
  /** 只在模块初始化时取一次；重新订阅不能重置，否则切库首帧无法识别代际变化。 */
  lastIndexGeneration: number;
}

const subscriptions: SubscriptionRuntime = {
  offs: [],
  bridgeOff: null,
  lastIndexGeneration: coreRuntime.getGeneration(),
};

function disposeSubscriptions(): void {
  subscriptions.offs.forEach((off) => off());
  subscriptions.offs.length = 0;
  if (subscriptions.bridgeOff !== null) {
    subscriptions.bridgeOff();
    subscriptions.bridgeOff = null;
  }
}

function subscribeAll(): void {
  const core = coreRuntime.getCore();
  subscriptions.offs.push(
    core.subscribe((snapshot) => {
      useCoreSessionStore.setState({
        status: snapshot.status,
        identity: snapshot.identity,
        constants: snapshot.constants,
        lastError: snapshot.lastError,
      });
    }),
    core.subscribeIndex((index) => {
      // 代际变化即切库/重建；同一会话内的扫描/外部变更仍按索引对象变化处理。
      const generation = coreRuntime.getGeneration();
      const changed = linkIndexNeedsReset(
        subscriptions.lastIndexGeneration,
        generation,
        index,
        useVaultIndexStore.getState().index,
      );
      subscriptions.lastIndexGeneration = generation;
      useVaultIndexStore.setState(
        changed
          ? { index, linkIndex: null, linkIndexStatus: 'idle', linkIndexError: null }
          : { index },
      );
    }),
    core.subscribeDocuments((docs) => {
      useDocSessionStore.setState({ docs });
    }),
  );
}

export interface CoreSessionState {
  readonly status: CoreStatus;
  readonly identity: VaultIdentityDto | null;
  readonly constants: VaultConstantsDto | null;
  readonly lastError: EmberIpcError | null;
  readonly start: () => Promise<void>;
  readonly disposeCore: () => Promise<void>;
  readonly rebuildCore: () => Promise<void>;
}

const initialSnap = coreRuntime.getCore().getSnapshot();

export const useCoreSessionStore = create<CoreSessionState>()(() => ({
  status: initialSnap.status,
  identity: initialSnap.identity,
  constants: initialSnap.constants,
  lastError: initialSnap.lastError,
  start: () => coreRuntime.getCore().start(),
  disposeCore: () => {
    disposeSubscriptions();
    coreRuntime.dispose();

    useCoreSessionStore.setState({
      status: 'starting',
      identity: null,
      constants: null,
      lastError: null,
    });
    useVaultIndexStore.setState({
      index: createIndex([]),
      linkIndex: null,
      linkIndexStatus: 'idle',
      linkIndexError: null,
    });
    useDocSessionStore.setState({ docs: new Map() });
    useCanvasSessionStore.setState({ canvasRegistry: createCanvasEngineRegistry() });
    useLibraryDataStore.getState().reset();
    return Promise.resolve();
  },
  rebuildCore: async () => {
    disposeSubscriptions();
    const core = coreRuntime.recreate();

    subscriptions.bridgeOff = bridgeCoreEvents(core.events, pushNotice);
    subscribeAll();

    const snap = core.getSnapshot();
    useCoreSessionStore.setState({
      status: snap.status,
      identity: snap.identity,
      constants: snap.constants,
      lastError: snap.lastError,
    });
    useVaultIndexStore.setState({
      index: core.getIndex(),
      linkIndex: null,
      linkIndexStatus: 'idle',
      linkIndexError: null,
    });
    useDocSessionStore.setState({ docs: core.getDocuments() });
    useCanvasSessionStore.setState({ canvasRegistry: createCanvasEngineRegistry() });

    await core.start();
  },
}));

// 初始化：挂桥 + 三个切片订阅。
subscriptions.bridgeOff = bridgeCoreEvents(coreRuntime.getCore().events, pushNotice);
subscribeAll();
