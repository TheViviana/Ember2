/**
 * C1-D D-b/D-c：编辑器 Markdown 引用生成、载荷读取与六类拖放裁决。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mediaKindFromLibraryPath,
  mediaLabelFromPath,
  mediaMarkdown,
} from '../../src/editor/drop.ts';

void test('文件名作标签；空路径回退原文', () => {
  assert.equal(mediaLabelFromPath('media/image/abc.png'), 'abc.png');
  assert.equal(mediaLabelFromPath(''), '');
});

void test('图片用 ![]()，音频与无法判型用普通链接', () => {
  assert.equal(mediaMarkdown('media/image/abc.png', 'image'), '![abc.png](media/image/abc.png)');
  assert.equal(mediaMarkdown('media/audio/song.mp3', 'audio'), '[song.mp3](media/audio/song.mp3)');
  assert.equal(mediaMarkdown('media/other/blob', null), '[blob](media/other/blob)');
});

void test('媒体类型先按目录前缀、再按扩展名兜底', () => {
  assert.equal(mediaKindFromLibraryPath('media/image/a.png'), 'image');
  assert.equal(mediaKindFromLibraryPath('media/audio/a.dat'), 'audio');
  assert.equal(mediaKindFromLibraryPath('media/video/a.dat'), 'video');
  assert.equal(mediaKindFromLibraryPath('media/other/song.mp3'), 'audio');
  assert.equal(mediaKindFromLibraryPath('media/other/blob'), null);
});
