import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlToArticle } from '../../src/core/html-to-markdown.ts';

function htmlToMarkdown(html: string): string {
  return htmlToArticle(html).markdown;
}

void test('空文档与纯空白返回空串', () => {
  assert.equal(htmlToMarkdown(''), '');
  assert.equal(htmlToMarkdown('   \n\t '), '');
  assert.equal(htmlToMarkdown('<html><body></body></html>'), '');
});

void test('标题优先输出为一级标题，正文另起段落', () => {
  const html =
    '<html><head><title>页面 &amp; 标题</title></head><body><article><p>正文</p></article></body></html>';
  assert.equal(htmlToMarkdown(html), '# 页面 & 标题\n\n正文');
});

void test('只有标题时只返回标题块', () => {
  assert.equal(
    htmlToMarkdown('<html><head><title>孤立标题</title></head><body></body></html>'),
    '# 孤立标题',
  );
});

void test('只有正文时不含标题行', () => {
  assert.equal(htmlToMarkdown('<body><p>正文</p></body>'), '正文');
});

void test('htmlToArticle 分开返回 title / body，供 runner 判定正文为空', () => {
  assert.deepEqual(
    htmlToArticle('<head><title>T</title></head><body><article><p>B</p></article></body>'),
    { title: 'T', body: 'B', markdown: '# T\n\nB' },
  );
  // 标题只在 head：body 为空，但 markdown 仍以 `# T` 开头，runner 依赖 body === '' 提示。
  assert.deepEqual(
    htmlToArticle('<head><title>T</title></head><body></body>'),
    { title: 'T', body: '', markdown: '# T' },
  );
  assert.deepEqual(
    htmlToArticle('<body><p>B</p></body>'),
    { title: '', body: 'B', markdown: 'B' },
  );
  assert.deepEqual(
    htmlToArticle('<body></body>'),
    { title: '', body: '', markdown: '' },
  );
});

void test('正文内 h1 不会被误当作页面标题', () => {
  assert.deepEqual(
    htmlToArticle('<body><h1>正文大标题</h1><p>x</p></body>'),
    { title: '', body: '# 正文大标题\n\nx', markdown: '# 正文大标题\n\nx' },
  );
});

void test('标题层级、强调与行内代码', () => {
  const html =
    '<body><h1>大</h1><h3>小</h3><p><strong>粗</strong>与<em>斜</em>和<code>x = 1</code></p></body>';
  assert.equal(htmlToMarkdown(html), '# 大\n\n### 小\n\n**粗**与*斜*和`x = 1`');
});

void test('段落内 br 保留换行、hr 输出分隔线', () => {
  assert.equal(htmlToMarkdown('<body><p>甲<br>乙</p><hr></body>'), '甲\n乙\n\n---');
});

void test('实体解码：命名与十进制/十六进制，未知实体原样保留', () => {
  // `&nbsp;` 故意不替换为普通空格：保留原文，避免与真实空格混淆。
  const html = '<body><p>A &amp; B &lt;x&gt; &quot;q&quot; &#39;s&#39; &#x4F60;&#22909; &nbsp; &foo;</p></body>';
  assert.equal(htmlToMarkdown(html), 'A & B <x> "q" \'s\' 你好 &nbsp; &foo;');
});

void test('实体只解码一次，不递归处理双重编码', () => {
  // `&amp;#106;` 解一次得到字面量 `&#106;`，不能再解成 `j`。
  assert.equal(htmlToMarkdown('<body><p>&amp;#106;avascript:</p></body>'), '&#106;avascript:');
  assert.equal(
    htmlToMarkdown('<body><p><a href="https://a.test/?x=&amp;#106;">链</a></p></body>'),
    '[链](https://a.test/?x=&#106;)',
  );
});

void test('实体解码同样作用于属性值', () => {
  assert.equal(
    htmlToMarkdown('<body><p><a href="https://a.test/?a=1&amp;b=2">链</a></p></body>'),
    '[链](https://a.test/?a=1&b=2)',
  );
});

void test('危险协议链接丢弃 href、只留文本', () => {
  for (const href of [
    'javascript:alert(1)',
    'data:text/html,<b>x</b>',
    'vbscript:msgbox(1)',
    'java\nscript:alert(1)',
    '  JavaScript:alert(1)',
  ]) {
    assert.equal(
      htmlToMarkdown(`<body><p><a href="${href}">点我</a></p></body>`),
      '点我',
      href,
    );
  }
});

void test('数字实体编码的 javascript: 先解码再判定，仍被拦截', () => {
  // `&#106;` = `j`；必须先解码属性值再做协议检查，否则会生成可点击的 javascript: 链接。
  for (const href of [
    '&#106;avascript:alert(1)',
    '&#x6A;avascript:alert(1)',
    'java&#115;cript:alert(1)',
  ]) {
    assert.equal(
      htmlToMarkdown(`<body><p><a href="${href}">点我</a></p></body>`),
      '点我',
      href,
    );
  }
});

void test('安全链接与空 href', () => {
  assert.equal(
    htmlToMarkdown('<body><p><a href="https://a.test/x">a</a></p></body>'),
    '[a](https://a.test/x)',
  );
  assert.equal(htmlToMarkdown('<body><p><a>裸文本</a></p></body>'), '裸文本');
});

void test('图片只输出 alt，空 alt 不输出节点', () => {
  // 不输出 src（`![alt]()`）是 plan 的已知降级：部分渲染器可能显示占位图标，由 UI 状态行提示。
  assert.equal(
    htmlToMarkdown('<body><p>前 <img alt="图 &amp; 注" src="a.png"> 后</p></body>'),
    '前 ![图 & 注]() 后',
  );
  assert.equal(htmlToMarkdown('<body><p>a<img src="a.png">b</p></body>'), 'ab');
  assert.equal(htmlToMarkdown('<body><p>a<img alt="" src="a.png">b</p></body>'), 'ab');
});

void test('script/style/noscript/iframe/svg 整块丢弃', () => {
  const html =
    '<body><p>可</p><script>var x = 1 < 2;</script><style>.a{color:red}</style>' +
    '<noscript>无脚本</noscript><iframe src="x">内嵌</iframe><svg><text>矢量</text></svg></body>';
  assert.equal(htmlToMarkdown(html), '可');
});

void test('嵌套列表保留层级', () => {
  const html = '<body><ul><li>一<ul><li>一甲</li><li>一乙</li></ul></li><li>二</li></ul></body>';
  assert.equal(htmlToMarkdown(html), '- 一\n\n  - 一甲\n  - 一乙\n- 二');
});

void test('有序列表按序号输出', () => {
  const html = '<body><ol><li>甲</li><li>乙</li></ol></body>';
  assert.equal(htmlToMarkdown(html), '1. 甲\n2. 乙');
});

void test('省略结束标签的 li 不串层', () => {
  const html = '<body><ul><li>甲<li>乙<li>丙</ul></body>';
  assert.equal(htmlToMarkdown(html), '- 甲\n- 乙\n- 丙');
});

void test('li 内嵌 p 时 li 与 p 一起隐式闭合，后续兄弟不吞进 p', () => {
  const html = '<body><ul><li><p>甲</li><li>乙</li></ul></body>';
  assert.equal(htmlToMarkdown(html), '- 甲\n- 乙');
});

void test('tr 内连续 td 各自成格，tr 闭合', () => {
  const html =
    '<body><table><tbody><tr><td>a<td>b</tr><tr><td>c</td><td>d</td></tr></tbody></table></body>';
  assert.equal(htmlToMarkdown(html), 'a | b\nc | d');
});

void test('dl 内 dt / dd 交替隐式闭合', () => {
  const html = '<body><dl><dt>a<dd>b<dt>c<dd>d</dl></body>';
  assert.equal(htmlToMarkdown(html), 'a\n\nb\n\nc\n\nd');
});

void test('块级标签开启时隐式闭合未关闭的 p', () => {
  const html = '<body><p>甲<div>乙</div><p>丙</p></body>';
  assert.equal(htmlToMarkdown(html), '甲\n\n乙\n\n丙');
});

void test('pre/code 保留缩进与 language- 语言标记', () => {
  const html =
    '<body><pre><code class="language-ts">const a = 1;\n  const b = 2;\n</code></pre></body>';
  assert.equal(htmlToMarkdown(html), '```ts\nconst a = 1;\n  const b = 2;\n```');
});

void test('无 code 子节点的 pre 保留原文缩进', () => {
  assert.equal(
    htmlToMarkdown('<body><pre>  a\n   b</pre></body>'),
    '```\n  a\n   b\n```',
  );
});

void test('pre 内容含三反引号时改用四反引号围栏', () => {
  const html = '<body><pre><code>```js\nx\n```</code></pre></body>';
  assert.equal(htmlToMarkdown(html), '````\n```js\nx\n```\n````');
});

void test('blockquote 每行加引用前缀', () => {
  assert.equal(
    htmlToMarkdown('<body><blockquote><p>引</p><p>用</p></blockquote></body>'),
    '> 引\n>\n> 用',
  );
});

void test('表格降级为纯文本，不生成 Markdown 表格语法', () => {
  const html =
    '<body><table><thead><tr><th>名</th><th>值</th></tr></thead>' +
    '<tbody><tr><td>a</td><td>1</td></tr></tbody></table></body>';
  assert.equal(htmlToMarkdown(html), '名 | 值\na | 1');
});

void test('未知标签按文本透传', () => {
  assert.equal(
    htmlToMarkdown('<body><custom>自定义</custom><p>段</p></body>'),
    '自定义\n\n段',
  );
});

void test('正文容器优先级 article → main → body', () => {
  const withArticle =
    '<html><body><main><article><p>文章</p></article><p>主页</p></main><p>页脚</p></body></html>';
  assert.equal(htmlToMarkdown(withArticle), '文章');

  const withMain = '<html><body><main><p>主</p></main><p>外</p></body></html>';
  assert.equal(htmlToMarkdown(withMain), '主');

  const withBody = '<html><body><p>正文</p></body></html>';
  assert.equal(htmlToMarkdown(withBody), '正文');
});

void test('无 html/body 包裹的片段按整篇渲染', () => {
  assert.equal(htmlToMarkdown('<h2>片</h2><p>段</p>'), '## 片\n\n段');
});

void test('注释与 doctype 不进入输出', () => {
  assert.equal(
    htmlToMarkdown('<!doctype html><!-- 说明 --><body><!-- 内注释 --><p>正</p></body>'),
    '正',
  );
});

void test('转换器自身不截断超长正文', () => {
  const text = 'a'.repeat(5000);
  assert.equal(htmlToMarkdown(`<body><p>${text}</p></body>`), text);
});