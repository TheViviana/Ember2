/**
 * 备份恢复面板状态机（`restore-flow.ts`）：只测纯逻辑，不碰 IPC / React。
 *
 * 钉住三件事：
 * - 在途（inspecting / restoring）只吃本阶段 resolver，避免换目录后结果错配；
 * - 只有「已识别备份」才允许确认恢复，且确认后按钮必须禁用；
 * - 取消选择不进 error、不清已有结果。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BackupInspectDto, BackupRestoreReportDto } from '../../../src/types/ipc.ts';
import {
  INITIAL_RESTORE_STATE,
  canConfirmRestore,
  describeRestoreReport,
  isRestoreBusy,
  restoreReducer,
  type RestoreAction,
  type RestoreState,
} from '../../../src/features/backup/restore-flow.ts';

const BACKUP_DIR = '/Users/zero/Backups/ember-20261223-101010';

const INSPECT: BackupInspectDto = Object.freeze({
  path: BACKUP_DIR,
  version: 1,
  createdAt: '2026-12-23T02:10:10Z',
  sourceRoot: '/Users/zero/Documents/Ember',
  files: 42,
  bytes: 1_048_576,
});

const REPORT: BackupRestoreReportDto = Object.freeze({
  path: BACKUP_DIR,
  snapshotPath: '/Users/zero/Documents/Ember-restore-snapshot-20261223101500',
  backupCreatedAt: '2026-12-23T02:10:10Z',
  files: 42,
  added: 5,
  overwritten: 37,
  bytes: 1_048_576,
  createdAt: '2026-12-23T02:15:00Z',
});

function run(state: RestoreState, action: RestoreAction): RestoreState {
  return restoreReducer(state, action);
}

function ready(): RestoreState {
  const picking = run(INITIAL_RESTORE_STATE, { type: 'PICK', dir: BACKUP_DIR });
  return run(picking, { type: 'INSPECT_OK', inspect: INSPECT });
}

void test('初始态：四段皆空，不允许确认，也不被视为在途', () => {
  assert.equal(INITIAL_RESTORE_STATE.status, 'idle');
  assert.equal(INITIAL_RESTORE_STATE.source, null);
  assert.equal(INITIAL_RESTORE_STATE.inspect, null);
  assert.equal(canConfirmRestore(INITIAL_RESTORE_STATE), false);
  assert.equal(isRestoreBusy(INITIAL_RESTORE_STATE.status), false);
});

void test('选择目录后进入 inspecting，识别结果回来才允许确认', () => {
  const picking = run(INITIAL_RESTORE_STATE, { type: 'PICK', dir: BACKUP_DIR });
  assert.equal(picking.status, 'inspecting');
  assert.equal(picking.source, BACKUP_DIR);
  assert.equal(canConfirmRestore(picking), false, '只是在途，不能直接确认');
  assert.equal(isRestoreBusy(picking.status), true);

  const inspected = run(picking, { type: 'INSPECT_OK', inspect: INSPECT });
  assert.equal(inspected.status, 'ready');
  assert.equal(inspected.inspect?.files, 42);
  assert.equal(canConfirmRestore(inspected), true);
});

void test('用户取消选择：不进 error，也不清掉已识别结果', () => {
  const state = ready();
  const cancelled = run(state, { type: 'PICK', dir: null });
  assert.equal(cancelled, state, '取消必须原态返回（引用相等）');
});

void test('in-flight 期间只接受本阶段 resolver', () => {
  const picking = run(INITIAL_RESTORE_STATE, { type: 'PICK', dir: BACKUP_DIR });
  assert.equal(run(picking, { type: 'CONFIRM' }), picking, 'inspect 途中不许确认');
  assert.equal(run(picking, { type: 'RESTORE_OK', report: REPORT }), picking);

  const restoring = run(ready(), { type: 'CONFIRM' });
  assert.equal(restoring.status, 'restoring');
  assert.equal(run(restoring, { type: 'PICK', dir: '/tmp/other' }), restoring);
  assert.equal(run(restoring, { type: 'INSPECT_OK', inspect: INSPECT }), restoring);
});

void test('确认 → 恢复中 → 完成：报告与快照路径进结果', () => {
  const restoring = run(ready(), { type: 'CONFIRM' });
  assert.equal(isRestoreBusy(restoring.status), true);
  assert.equal(canConfirmRestore(restoring), false, '恢复中按钮必须禁用');

  const done = run(restoring, { type: 'RESTORE_OK', report: REPORT });
  assert.equal(done.status, 'done');
  assert.equal(done.report?.snapshotPath, REPORT.snapshotPath);
  assert.equal(done.error, null);
  assert.match(describeRestoreReport(REPORT), /覆盖 37/);
  assert.match(describeRestoreReport(REPORT), /新增 5/);
});

void test('两个阶段的失败各自带 phase，便于文案分清「不是备份」与「没恢复成」', () => {
  const picking = run(INITIAL_RESTORE_STATE, { type: 'PICK', dir: '/tmp/not-a-backup' });
  const badBackup = run(picking, {
    type: 'INSPECT_ERR',
    code: 'E_INVALID_ARG',
    message: '该目录不是 Ember 备份（缺少 manifest.json）',
  });
  assert.equal(badBackup.status, 'error');
  assert.equal(badBackup.error?.phase, 'inspect');

  const failed = run(run(ready(), { type: 'CONFIRM' }), {
    type: 'RESTORE_ERR',
    code: 'E_READONLY',
    message: '库当前为只读状态',
  });
  assert.equal(failed.status, 'error');
  assert.equal(failed.error?.phase, 'restore');
  assert.equal(failed.report, null, '失败不得残留半份报告');
});

void test('选择器异常（非取消）落 error；RESET 回到初始态', () => {
  const broken = run(INITIAL_RESTORE_STATE, {
    type: 'PICK_ERR',
    code: undefined,
    message: '系统选择器不可用',
  });
  assert.equal(broken.status, 'error');
  assert.equal(broken.error?.phase, 'inspect');

  const reset = run(broken, { type: 'RESET' });
  assert.deepEqual(reset, INITIAL_RESTORE_STATE);
});

void test('ready 态再换一个备份目录会清空旧结果', () => {
  const done = run(run(ready(), { type: 'CONFIRM' }), { type: 'RESTORE_OK', report: REPORT });
  const next = run(done, { type: 'PICK', dir: '/Users/zero/Backups/another' });
  assert.equal(next.status, 'inspecting');
  assert.equal(next.report, null);
  assert.equal(next.inspect, null);
  assert.equal(next.source, '/Users/zero/Backups/another');
});
