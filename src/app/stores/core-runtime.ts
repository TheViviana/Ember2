/**
 * 当前 EmberCore 的运行时持有层。
 *
 * 不依赖 React / zustand；core-session 负责订阅与生命周期编排，
 * 各切片 store 只通过这里取“当前 core”，避免互相 import 形成环。
 * 可变引用藏在工厂闭包内，满足 gate:mutable-exports。
 */
import { createEmberCore, type EmberCore } from '../../core/core';
import { createSystemClock } from '../../core/ports';
import { canvasPort } from '../../data/app-api.ts';
import { createTauriEventPort } from '../../data/event-port';
import { createTauriVaultPort } from '../../data/vault-port';

function createCore(): EmberCore {
  return createEmberCore({
    vault: createTauriVaultPort(),
    events: createTauriEventPort(),
    clock: createSystemClock(),
    canvas: canvasPort,
  });
}

function createCoreRuntime() {
  let core = createCore();
  const generation = { value: 0 };

  return Object.freeze({
    getCore(): EmberCore {
      return core;
    },
    getGeneration(): number {
      return generation.value;
    },
    /** dispose 旧实例并使所有旧会话异步任务失效。 */
    dispose(): void {
      core.dispose();
      generation.value += 1;
    },
    /** 销毁旧实例、递增代际并创建新实例。 */
    recreate(): EmberCore {
      core.dispose();
      generation.value += 1;
      core = createCore();
      return core;
    },
  });
}

export const coreRuntime = Object.freeze(createCoreRuntime());
