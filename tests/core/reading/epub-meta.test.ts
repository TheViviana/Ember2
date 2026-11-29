/**
 * M3 P1：EPUB 书名回填判定（纯逻辑）。
 *
 * 候选集中的「未命名文档」与裸 hash 名是对方案候选集的防御性扩展，
 * 用于兼容 M1 早期无 sourceName 的记录形态（见 epub-meta.ts 注释）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planTitleBackfill, type TitleBackfillInput } from '../../../src/core/reading/epub-meta.ts';

const HASH = 'ab'.repeat(32);

function input(overrides: Partial<TitleBackfillInput> = {}): TitleBackfillInput {
  return {
    currentTitle: '思考，快与慢',
    currentAuthor: '',
    mediaFileName: `${HASH}.epub`,
    sourceName: '思考，快与慢.epub',
    opf: { title: 'Thinking, Fast and Slow', author: 'Daniel Kahneman' },
    ...overrides,
  };
}

void test('title 仍等于导入文件名时回填，并补作者', () => {
  assert.deepEqual(planTitleBackfill(input()), {
    title: 'Thinking, Fast and Slow',
    author: 'Daniel Kahneman',
  });
});

void test('title 等于去扩展名文件名/库内 hash 文件名时也回填', () => {
  const opf = { title: 'OPF 书名', author: '' };
  assert.deepEqual(planTitleBackfill(input({ currentTitle: '思考，快与慢', opf })), {
    title: 'OPF 书名',
  });
  assert.deepEqual(planTitleBackfill(input({ currentTitle: `${HASH}.epub`, opf })), {
    title: 'OPF 书名',
  });
  assert.deepEqual(planTitleBackfill(input({ currentTitle: HASH, opf })), { title: 'OPF 书名' });
});

void test('老记录无 sourceName：hash 文件名仍回填，手改标题不回填', () => {
  const legacy = input({ sourceName: undefined, opf: { title: 'OPF 书名', author: '' } });
  assert.deepEqual(planTitleBackfill({ ...legacy, currentTitle: HASH }), { title: 'OPF 书名' });
  assert.deepEqual(planTitleBackfill({ ...legacy, currentTitle: `${HASH}.epub` }), {
    title: 'OPF 书名',
  });
  assert.equal(planTitleBackfill({ ...legacy, currentTitle: '我自己改的名字' }), null);
});

void test('手改标题（不再匹配任何自动值）永远不覆盖', () => {
  assert.equal(planTitleBackfill(input({ currentTitle: '我的批注版' })), null);
});

void test('空标题与「未命名文档」可回填', () => {
  const opf = { title: 'OPF 书名', author: '' };
  assert.deepEqual(planTitleBackfill(input({ currentTitle: '', opf })), { title: 'OPF 书名' });
  assert.deepEqual(planTitleBackfill(input({ currentTitle: '未命名文档', opf })), {
    title: 'OPF 书名',
  });
});

void test('OPF 无书名时不回填；已有作者不覆盖', () => {
  assert.equal(planTitleBackfill(input({ opf: { title: '   ', author: 'X' } })), null);
  assert.deepEqual(
    planTitleBackfill(input({ currentAuthor: '已有作者' })),
    { title: 'Thinking, Fast and Slow' },
  );
});

void test('已经是 OPF 书名且作者一致时返回 null（幂等）', () => {
  assert.equal(
    planTitleBackfill(
      input({
        currentTitle: 'Thinking, Fast and Slow',
        currentAuthor: 'Daniel Kahneman',
      }),
    ),
    null,
  );
});

void test('sourceName 含目录/反斜杠/空白时按 basename 匹配', () => {
  const opf = { title: 'OPF 书名', author: '' };
  assert.deepEqual(
    planTitleBackfill(
      input({ currentTitle: '思考，快与慢', sourceName: '/Users/zero/Books/思考，快与慢.epub', opf }),
    ),
    { title: 'OPF 书名' },
  );
  assert.deepEqual(
    planTitleBackfill(
      input({ currentTitle: 'Book', sourceName: 'C:\\Books\\Book.EPUB', opf }),
    ),
    { title: 'OPF 书名' },
  );
  assert.deepEqual(
    planTitleBackfill(input({ currentTitle: '思考，快与慢', sourceName: '  思考，快与慢.epub  ', opf })),
    { title: 'OPF 书名' },
  );
});

void test('sourceName 为 undefined 不会把 title=undefined 误判命中', () => {
  const legacy = input({ sourceName: undefined, currentTitle: 'undefined' });
  assert.equal(planTitleBackfill(legacy), null);
});