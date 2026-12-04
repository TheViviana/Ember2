/**
 * 已打开文档的会话 store：live 正文、保存状态、冲突与文档命令。
 *
 * 领域状态仍在 core/doc-store；这里只保存不可变快照并薄委托动作。
 * 全库元数据索引属于 vault-index-store，本 store 不复制那份 Map。
 */
import { create } from 'zustand';
import type { CreateDocResult, WriteDocTextResult } from '../../core/core';
import type { ConflictChoice, DocState, SaveOutcome } from '../../core/doc-store';
import { docApi } from '../../data/app-api.ts';
import { readDocSnapshot } from '../doc-text.ts';
import { coreRuntime } from './core-runtime';

export interface DocSessionState {
  readonly docs: ReadonlyMap<string, DocState>;
  readonly resolveDocPath: (from: string) => string | null;
  readonly openDoc: (path: string) => Promise<DocState>;
  readonly closeDoc: (path: string) => void;
  readonly editDoc: (path: string, text: string) => void;
  readonly saveDoc: (path: string) => Promise<SaveOutcome>;
  readonly resolveDocConflict: (path: string, choice: ConflictChoice) => Promise<DocState>;
  readonly flushDocs: () => Promise<void>;
  readonly createDoc: (rel: string) => Promise<CreateDocResult>;
  readonly writeDocText: (
    path: string,
    text: string,
    expectedSha: string,
  ) => Promise<WriteDocTextResult>;
  /** 文档节点预览的只读磁盘快照，不改变已打开文档状态。 */
  readonly readDocSnapshot: (path: string) => Promise<string>;
}

const initialCore = coreRuntime.getCore();

export const useDocSessionStore = create<DocSessionState>()(() => ({
  docs: initialCore.getDocuments(),
  resolveDocPath: (from) => coreRuntime.getCore().resolveDocPath(from),
  openDoc: (path) => coreRuntime.getCore().openDoc(path),
  closeDoc: (path) => coreRuntime.getCore().closeDoc(path),
  editDoc: (path, text) => coreRuntime.getCore().editDoc(path, text),
  saveDoc: (path) => coreRuntime.getCore().saveDoc(path),
  resolveDocConflict: (path, choice) => coreRuntime.getCore().resolveDocConflict(path, choice),
  flushDocs: () => coreRuntime.getCore().flushDocs(),
  createDoc: (rel) => coreRuntime.getCore().createDoc(rel),
  writeDocText: (path, text, expectedSha) =>
    coreRuntime.getCore().writeDocText(path, text, expectedSha),
  readDocSnapshot: (path) =>
    readDocSnapshot(path, {
      liveText: () => null,
      readDisk: async (target) => {
        const doc = await docApi.read(target);
        return doc.text;
      },
    }),
}));
