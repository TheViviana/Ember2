/**
 * annotation-merge：冲突写回的标注合并策略。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeAnnotations, sameIdConflicts } from '../../../src/features/reading/annotation-merge.ts';
import type { ReadingAnnotationV1 } from '../../../src/types/ipc.ts';

function note(id: string, createdAt: string, text: string): ReadingAnnotationV1 {
  return {
    id,
    kind: 'note',
    note: text,
    createdAt,
    updatedAt: createdAt,
    anchor: { type: 'pdf', page: 1, rects: [] },
  };
}

void test('本地同 id 覆盖远端', () => {
  const merged = mergeAnnotations(
    [note('a', '2026-01-01T00:00:00.000Z', 'local')],
    [note('a', '2026-01-01T00:00:00.000Z', 'remote')],
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.note, 'local');
});

void test('远端独有保留，按 createdAt 升序', () => {
  const merged = mergeAnnotations(
    [note('b', '2026-01-02T00:00:00.000Z', 'b')],
    [note('a', '2026-01-01T00:00:00.000Z', 'a')],
  );
  assert.deepEqual(
    merged.map((item) => item.id),
    ['a', 'b'],
  );
});

void test('相同 createdAt 按 id 稳定排序', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const merged = mergeAnnotations([note('z', at, 'z')], [note('m', at, 'm')]);
  assert.deepEqual(
    merged.map((item) => item.id),
    ['m', 'z'],
  );
});

void test('空集合', () => {
  assert.deepEqual(mergeAnnotations([], []), []);
});

void test('同 id 按 updatedAt 较新者胜', () => {
  const older = { ...note('a', '2026-01-01T00:00:00.000Z', 'local'), updatedAt: '2026-01-01T00:00:01.000Z' };
  const newer = { ...note('a', '2026-01-01T00:00:00.000Z', 'remote'), updatedAt: '2026-01-01T00:00:02.000Z' };
  assert.equal(mergeAnnotations([older], [newer])[0]?.note, 'remote');
  assert.equal(mergeAnnotations([newer], [older])[0]?.note, 'remote');
});

void test('sameIdConflicts 只在 updatedAt 不同时报告', () => {
  const local = note('a', '2026-01-01T00:00:00.000Z', 'local');
  const same = { ...local, note: 'other' };
  const newer = { ...local, updatedAt: '2026-01-01T00:00:05.000Z' };
  assert.equal(sameIdConflicts([local], [same]), false);
  assert.equal(sameIdConflicts([local], [newer]), true);
  assert.equal(sameIdConflicts([local], [note('b', '2026-01-02T00:00:00.000Z', 'b')]), false);
});

void test('本地墓碑晚于远端修改：删除胜，旧副本不复活', () => {
  const base = note('a', '2026-01-01T00:00:00.000Z', 'old');
  const tombstone = {
    ...base,
    deletedAt: '2026-01-01T00:00:05.000Z',
    updatedAt: '2026-01-01T00:00:05.000Z',
  };
  const remoteEdit = { ...base, note: 'remote', updatedAt: '2026-01-01T00:00:03.000Z' };
  const merged = mergeAnnotations([tombstone], [remoteEdit]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.id, 'a');
  assert.equal(merged[0]?.deletedAt, tombstone.deletedAt);
});

void test('远端墓碑晚于本地修改：删除胜，本地修改不复活', () => {
  const base = note('a', '2026-01-01T00:00:00.000Z', 'old');
  const localEdit = { ...base, note: 'local', updatedAt: '2026-01-01T00:00:03.000Z' };
  const tombstone = {
    ...base,
    deletedAt: '2026-01-01T00:00:05.000Z',
    updatedAt: '2026-01-01T00:00:05.000Z',
  };
  const merged = mergeAnnotations([localEdit], [tombstone]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.deletedAt, tombstone.deletedAt);
});