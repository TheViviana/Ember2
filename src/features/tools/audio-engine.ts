import { formatUnknownError } from '../../core/errors.ts';

export type AudioEngineStatus = 'idle' | 'starting' | 'running' | 'stopping' | 'error';

/** 白噪音场景：按噪声「颜色」与慢速包络区分，全部由同一段环回缓冲合成。 */
export type AudioScene = 'rain' | 'fire' | 'cafe' | 'waves';

export const AUDIO_SCENES: readonly AudioScene[] = Object.freeze(['rain', 'fire', 'cafe', 'waves']);

export const AUDIO_SCENE_LABELS: Readonly<Record<AudioScene, string>> = Object.freeze({
  rain: '雨声',
  fire: '篝火',
  cafe: '咖啡馆',
  waves: '海浪',
});

export const DEFAULT_AUDIO_SCENE: AudioScene = 'rain';

export function parseAudioScene(value: unknown): AudioScene {
  return AUDIO_SCENES.find((scene) => scene === value) ?? DEFAULT_AUDIO_SCENE;
}

export interface AudioEngineSnapshot {
  readonly status: AudioEngineStatus;
  readonly volume: number;
  /** 当前场景；切换场景会重建噪声缓冲（播放中自动无缝换）。 */
  readonly scene: AudioScene;
  readonly error: string | null;
}

export type AudioContextFactory = () => AudioContext;
export type AudioEngineSubscriber = (snapshot: AudioEngineSnapshot) => void;

export interface AudioEngineOptions {
  readonly contextFactory?: AudioContextFactory;
  readonly volume?: number;
  readonly scene?: AudioScene;
}

export interface AudioEngineController {
  getSnapshot(this: void): AudioEngineSnapshot;
  subscribe(this: void, subscriber: AudioEngineSubscriber): () => void;
  start(this: void): Promise<void>;
  stop(this: void): Promise<void>;
  setVolume(this: void, volume: number): void;
  setScene(this: void, scene: AudioScene): void;
  dispose(this: void): Promise<void>;
}

const NOISE_SECONDS = 4;

/**
 * 逐场景生成环回噪声：只做「听感上说得通」的最低成本合成，不引入音频素材依赖。
 * - rain：白噪 + 高频偏置（细密感）；
 * - fire：低频偏重的褐色噪声 + 随机爆裂短脉冲；
 * - cafe：中频带通的浑浊噪声（人声底噪）；
 * - waves：白噪叠 0.12Hz 慢速起伏（呼吸感）。
 */
function fillSamples(samples: Float32Array, sampleRate: number, scene: AudioScene): void {
  let brown = 0;
  const sweep = (2 * Math.PI * 0.12) / sampleRate;
  for (let index = 0; index < samples.length; index += 1) {
    const white = Math.random() * 2 - 1;
    switch (scene) {
      case 'rain': {
        samples[index] = white * 0.55 + (Math.random() * 2 - 1) * 0.35;
        break;
      }
      case 'fire': {
        brown = (brown + 0.02 * white) / 1.02;
        const crackle = Math.random() < 0.0006 ? (Math.random() * 2 - 1) * 2.2 : 0;
        samples[index] = brown * 3.2 + white * 0.08 + crackle;
        break;
      }
      case 'cafe': {
        brown = (brown + 0.08 * white) / 1.08;
        samples[index] = brown * 1.6 + white * 0.12;
        break;
      }
      case 'waves':
      default: {
        const envelope = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(index * sweep));
        samples[index] = white * envelope * 0.7;
        break;
      }
    }
    // 夹到 [-1, 1]：fire 的爆裂会越界。
    samples[index] = Math.max(-1, Math.min(1, samples[index] ?? 0));
  }
}

const createDefaultContext: AudioContextFactory = () => {
  if (typeof globalThis.AudioContext !== 'function') {
    throw new Error('当前环境不支持 Web Audio');
  }
  return new globalThis.AudioContext();
};

function validateVolume(volume: number): void {
  if (!Number.isFinite(volume) || volume < 0 || volume > 1) {
    throw new RangeError('音量需为 0–1');
  }
}

export function createAudioEngine(options: AudioEngineOptions = {}): AudioEngineController {
  const contextFactory = options.contextFactory ?? createDefaultContext;
  const initialVolume = options.volume ?? 0.35;
  validateVolume(initialVolume);
  const initialScene = parseAudioScene(options.scene);

  let snapshot: AudioEngineSnapshot = {
    status: 'idle',
    volume: initialVolume,
    scene: initialScene,
    error: null,
  };
  let context: AudioContext | null = null;
  let source: AudioBufferSourceNode | null = null;
  let gain: GainNode | null = null;
  let sourceStarted = false;
  let operationVersion = 0;
  let startPromise: Promise<void> | null = null;
  let stopPromise: Promise<void> | null = null;
  let disposed = false;
  const subscribers = new Set<AudioEngineSubscriber>();

  const publish = (next: AudioEngineSnapshot): void => {
    snapshot = next;
    for (const subscriber of [...subscribers]) subscriber(snapshot);
  };

  const patch = (next: Partial<AudioEngineSnapshot>): void => {
    publish({ ...snapshot, ...next });
  };

  const start = (): Promise<void> => {
    if (disposed || snapshot.status === 'running') return Promise.resolve();
    if (startPromise !== null) return startPromise;
    if (stopPromise !== null) return stopPromise.then(start);

    const version = ++operationVersion;
    patch({ status: 'starting', error: null });
    const operation = (async (): Promise<void> => {
      try {
        // factory 与 resume 均在 start 的同步调用链中触发，符合用户手势激活要求。
        if (context === null) context = contextFactory();
        const activeContext = context;
        if (activeContext.state !== 'running') await activeContext.resume();
        if (disposed || version !== operationVersion || context !== activeContext) return;

        if (source === null) {
          const frameCount = Math.max(1, Math.floor(activeContext.sampleRate * NOISE_SECONDS));
          const buffer = activeContext.createBuffer(1, frameCount, activeContext.sampleRate);
          fillSamples(buffer.getChannelData(0), activeContext.sampleRate, snapshot.scene);

          const nextSource = activeContext.createBufferSource();
          const nextGain = activeContext.createGain();
          nextSource.buffer = buffer;
          nextSource.loop = true;
          nextGain.gain.value = snapshot.volume;
          nextSource.connect(nextGain);
          nextGain.connect(activeContext.destination);
          source = nextSource;
          gain = nextGain;
          sourceStarted = false;
        }

        if (!sourceStarted && source !== null) source.start(0);
        sourceStarted = true;
        patch({ status: 'running', error: null });
      } catch (error: unknown) {
        if (disposed || version !== operationVersion) return;
        patch({ status: 'error', error: formatUnknownError(error, String(error)) });
      }
    })();

    startPromise = operation;
    void operation.finally(() => {
      if (startPromise === operation) startPromise = null;
    });
    return operation;
  };

  const stop = (): Promise<void> => {
    if (stopPromise !== null) return stopPromise;
    const version = ++operationVersion;

    if (context === null && source === null && gain === null) {
      patch({ status: 'idle', error: null });
      return Promise.resolve();
    }

    patch({ status: 'stopping', error: null });
    const operation = (async (): Promise<void> => {
      let failure: unknown = null;
      const captureFailure = (error: unknown): void => {
        if (failure === null) failure = error;
      };

      const activeSource = source;
      const activeGain = gain;
      const wasStarted = sourceStarted;
      source = null;
      gain = null;
      sourceStarted = false;

      if (activeSource !== null) {
        if (wasStarted) {
          try { activeSource.stop(); } catch (error: unknown) { captureFailure(error); }
        }
        try { activeSource.disconnect(); } catch (error: unknown) { captureFailure(error); }
      }
      if (activeGain !== null) {
        try { activeGain.disconnect(); } catch (error: unknown) { captureFailure(error); }
      }

      const activeContext = context;
      if (activeContext !== null && activeContext.state !== 'closed') {
        try {
          await activeContext.close();
          context = null;
        } catch (error: unknown) {
          captureFailure(error);
        }
      } else {
        context = null;
      }

      if (version !== operationVersion) return;
      const failureForMessage: unknown = failure;
      patch({
        status: failure === null ? 'idle' : 'error',
        error: failure === null ? null : formatUnknownError(failure, String(failureForMessage)),
      });
    })();

    stopPromise = operation;
    void operation.finally(() => {
      if (stopPromise === operation) stopPromise = null;
    });
    return operation;
  };

  /** 换场景：缓冲内容变了，重建 source（播放中即无缝换台；未播放则只记偏好）。 */
  const setScene = (scene: AudioScene): void => {
    const next = parseAudioScene(scene);
    if (next === snapshot.scene) return;
    if (source !== null) {
      const wasStarted = sourceStarted;
      const previous = source;
      const nextGain = gain;
      source = null;
      sourceStarted = false;
      try {
        if (wasStarted) previous.stop();
      } catch {
        /* 已停止的 source 再 stop 会抛，这里不影响已换台的结果 */
      }
      try { previous.disconnect(); } catch { /* 同上：断连失败不阻断换台 */ }
      if (nextGain !== null) {
        try { nextGain.disconnect(); } catch { /* 同上 */ }
      }
      gain = null;
      // 换台后若仍在运行态，立刻用新场景重建；失败由 start() 统一落 error。
      patch({ scene: next });
      if (snapshot.status === 'running') {
        patch({ status: 'idle' });
        void start();
      }
      return;
    }
    patch({ scene: next });
  };

  const setVolume = (volume: number): void => {
    validateVolume(volume);
    if (gain !== null) gain.gain.value = volume;
    patch({ volume });
  };

  const dispose = (): Promise<void> => {
    if (disposed) return stopPromise ?? Promise.resolve();
    disposed = true;
    const operation = stop();
    void operation.finally(() => { subscribers.clear(); });
    return operation;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (subscriber) => {
      if (disposed) return () => undefined;
      subscribers.add(subscriber);
      return () => { subscribers.delete(subscriber); };
    },
    start,
    stop,
    setVolume,
    setScene,
    dispose,
  };
}
