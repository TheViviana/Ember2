/**
 * 王图标（24 viewBox 线稿）：与 `src/ui/piece-icons.tsx` 的 KingIcon 同路径。
 *
 * 画布卡片走纯 DOM、不引 React；`document.createElementNS` 不可用（测试假 DOM）
 * 时返回 null，由调用方跳过图标而不影响结构。
 */
const KING_PATHS: readonly string[] = [
  'M4 20a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z',
  'm6.7 18-1-1C4.35 15.682 3 14.09 3 12a5 5 0 0 1 4.95-5c1.584 0 2.7.455 4.05 1.818C13.35 7.455 14.466 7 16.05 7A5 5 0 0 1 21 12c0 2.082-1.359 3.673-2.7 5l-1 1',
  'M10 4h4',
  'M12 2v6.818',
];

export function createKingGlyph(className?: string): SVGSVGElement | null {
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
    return null;
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.25');
  svg.setAttribute('aria-hidden', 'true');
  if (className !== undefined) svg.setAttribute('class', className);
  for (const path of KING_PATHS) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    node.setAttribute('d', path);
    svg.append(node);
  }
  return svg;
}