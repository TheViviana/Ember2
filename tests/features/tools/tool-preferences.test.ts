/**
 * 2026-11-25：设置页要求「改完即存、重启不变」。
 * 效率工具（番茄钟时长、白噪音音量）此前只存在内存里，这里锁定持久化契约。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AUDIO_SCENE_KEY,
  AUDIO_VOLUME_KEY,
  POMODORO_DURATIONS_KEY,
  readAudioScene,
  readAudioVolume,
  readPomodoroDurations,
  writeAudioScene,
  writeAudioVolume,
  writePomodoroDurations,
} from '../../../src/features/tools/tool-preferences.ts';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => void data.delete(key),
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

void test('番茄钟时长写入后可按同名键读回', () => {
  const storage = memoryStorage();
  const preference = {
    focusMinutes: 45,
    shortBreakMinutes: 10,
    longBreakMinutes: 20,
    roundsBeforeLongBreak: 3,
  };
  writePomodoroDurations(preference, storage);
  assert.equal(storage.getItem(POMODORO_DURATIONS_KEY), JSON.stringify(preference));
  assert.deepEqual(readPomodoroDurations(storage), preference);
});

void test('旧版记录缺长休字段时按默认补齐，不丢已有设置', () => {
  const storage = memoryStorage();
  storage.setItem(POMODORO_DURATIONS_KEY, '{"focusMinutes":30,"shortBreakMinutes":8}');
  assert.deepEqual(readPomodoroDurations(storage), {
    focusMinutes: 30,
    shortBreakMinutes: 8,
    longBreakMinutes: 15,
    roundsBeforeLongBreak: 4,
  });
  storage.setItem(
    POMODORO_DURATIONS_KEY,
    '{"focusMinutes":30,"shortBreakMinutes":8,"longBreakMinutes":20,"roundsBeforeLongBreak":1}',
  );
  assert.equal(readPomodoroDurations(storage)?.roundsBeforeLongBreak, 4, '越界轮次回退默认');
});

void test('番茄钟时长缺省或越界时回退默认（返回 null）', () => {
  const storage = memoryStorage();
  assert.equal(readPomodoroDurations(storage), null);
  storage.setItem(POMODORO_DURATIONS_KEY, '{"focusMinutes":0,"shortBreakMinutes":5}');
  assert.equal(readPomodoroDurations(storage), null);
  storage.setItem(POMODORO_DURATIONS_KEY, 'not-json');
  assert.equal(readPomodoroDurations(storage), null);
});

void test('白噪音音量持久化并拒绝越界值', () => {
  const storage = memoryStorage();
  writeAudioVolume(0.62, storage);
  assert.equal(storage.getItem(AUDIO_VOLUME_KEY), '0.62');
  assert.equal(readAudioVolume(storage), 0.62);

  writeAudioVolume(1.4, storage);
  assert.equal(readAudioVolume(storage), 0.62, '越界写入不应覆盖旧值');
  storage.setItem(AUDIO_VOLUME_KEY, '2');
  assert.equal(readAudioVolume(storage), null);
});

void test('白噪音场景持久化，非法值回落雨声', () => {
  const storage = memoryStorage();
  assert.equal(readAudioScene(storage), null);
  writeAudioScene('waves', storage);
  assert.equal(storage.getItem(AUDIO_SCENE_KEY), 'waves');
  assert.equal(readAudioScene(storage), 'waves');
  storage.setItem(AUDIO_SCENE_KEY, 'thunderstorm');
  assert.equal(readAudioScene(storage), 'rain');
});
