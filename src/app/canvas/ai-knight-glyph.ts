/**
 * 紧凑 AI 节点的骑士线稿（静态内联 SVG）。
 *
 * 为什么不用 CSS mask：`.node::before/::after` 已被输入/输出端口占用，mask 方案会与
 * 端口抢同一个伪元素；且 WKWebView 对 mask 的 data URI/前缀支持不稳。内联 SVG 用
 * `currentColor` 取色，由 CSS 的 `color`（--ember-text-secondary）控制，浅深色都稳。
 */
export const AI_KNIGHT_SVG = [
  '<svg data-ai-knight="true" viewBox="0 0 32 32" fill="none" stroke="currentColor"',
  ' stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">',
  '<path d="M10.5 26.5c0-3.2 1.6-5.6 4.5-7.9-2.2-.7-3.5-2.2-3.7-4.2l-3.4.7.4-2.5 3.1-.5',
  'c.9-2 2.3-3.4 4.3-4.3V5.4h3.2v2.3c3.3 1.7 5.1 4.6 5.2 8.7v10.1"/>',
  '<path d="M9.5 26.5h17"/>',
  '<circle cx="15.4" cy="11.6" r=".55" fill="currentColor" stroke="none"/>',
  '<path d="M20.9 13.7c1.5 1.3 2.3 3.1 2.3 5.4"/>',
  '</svg>',
].join('');