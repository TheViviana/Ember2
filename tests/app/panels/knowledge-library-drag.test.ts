import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const SOURCE = readFileSync(
  join(process.cwd(), 'src/app/panels/KnowledgeLibraryBody.tsx'),
  'utf8',
);

/**
 * 2026-12-02 闪退回归：HTML5 dragstart 内再启动 Tauri 系统拖拽会同时占用拖拽会话，
 * 把卡片拖进画布时导致应用闪退。拖出桌面改用卡片上的专用手柄。
 */
void test('知识库卡片不并发系统拖拽，并用指针通道拖入画布', () => {
  const start = SOURCE.indexOf('const handleCardDragStart');
  assert.ok(start >= 0, '应存在 handleCardDragStart');
  const end = SOURCE.indexOf('}, []);', start);
  assert.ok(end > start, 'handleCardDragStart 应为 useCallback');
  const body = SOURCE.slice(start, end);
  assert.match(body, /LIBRARY_DRAG_MIME/);
  assert.doesNotMatch(body, /startFileDrag\s*\(/, '拖入画布不得并发启动系统拖拽');
  // 画布落点只认共享 DND 协议；只写私有 MIME 会导致拖入画布“没反应”。
  assert.match(body, /DND_MIME/);
  assert.match(body, /serializePayload\s*\(/);
  assert.match(body, /kind:\s*'doc'/);
  assert.match(body, /kind:\s*'media'/);
  // 2026-12-02：WKWebView 不发起 HTML5 拖拽，卡片必须走指针拖拽通道。
  assert.match(SOURCE, /beginPointerDragSession/);
  assert.match(SOURCE, /dispatchPointerDragDrop/);
  assert.ok(SOURCE.includes('onPointerDown={(event) => onPointerDown(event, item)}'));

  const dragOut = SOURCE.indexOf('className={styles.cardDragOut}');
  assert.ok(dragOut >= 0, '应保留拖到桌面的独立手柄');
  assert.match(SOURCE.slice(dragOut), /startFileDrag\s*\(/);
});