/**
 * 棋子线稿：只给 6 个核心功能用。
 *
 * 后=搜索、马=AI、车=画布、象=看板、王=设置、兵=新建。
 * 与普通线性图标同一套几何规范：24 坐标系、1.25px 有效描边、currentColor。
 * 轮廓几何取自 Lucide 棋子图标（ISC），按 Ember 的 1.25px 描边与按钮尺寸重新取景。
 */
import { Icon } from './icon.tsx';
import type { IconSize } from './icon-metrics.ts';

export interface PieceIconProps {
  readonly size?: IconSize;
  readonly className?: string;
}

/** 后：搜索。三尖冠 + 三枚冠珠 + 底座。 */
export function QueenIcon({ size = 16, className }: PieceIconProps) {
  return (
    <Icon size={size} className={className}>
      <path d="M10.68 5.5 9.684 10.48a.65.65 0 0 1-1.131.295L5.885 7.663" />
      <path d="m13.32 5.5.995 4.98a.65.65 0 0 0 1.131.296l2.668-3.113" />
      <path d="M20.428 8.952 17.5 18" />
      <path d="M4 20a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
      <path d="M6.5 18 3.571 8.952" />
      <circle cx="12" cy="4" r="2" />
      <circle cx="20" cy="7" r="2" />
      <circle cx="4" cy="7" r="2" />
    </Icon>
  );
}

/** 马：AI。马头 + 鬃毛 + 双耳 + 胸口 + 底座。 */
export function KnightIcon({ size = 16, className }: PieceIconProps) {
  return (
    <Icon size={size} className={className}>
      <path d="M5 20a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" />
      <path d="M16.5 18c1-2 2.5-5 2.5-9a7 7 0 0 0-7-7H6.635a1 1 0 0 0-.768 1.64L7 5l-2.32 5.802a2 2 0 0 0 .95 2.526l2.87 1.456" />
      <path d="M9.713 12.185 7 18" />
    </Icon>
  );
}

/** 车：画布。城垛 + 收腰塔身 + 底座。 */
export function RookIcon({ size = 16, className }: PieceIconProps) {
  return (
    <Icon size={size} className={className}>
      <path d="M5 20a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" />
      <path d="M10 2v2" />
      <path d="M14 2v2" />
      <path d="m17 18-1-9" />
      <path d="M6 2v5a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V2" />
      <path d="M6 4h12" />
      <path d="m7 18 1-9" />
    </Icon>
  );
}

/** 象：看板。尖顶冠 + 十字刻线 + 底座。 */
export function BishopIcon({ size = 16, className }: PieceIconProps) {
  return (
    <Icon size={size} className={className}>
      <path d="M5 20a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" />
      <path d="M15 18c1.5-.615 3-2.461 3-4.923C18 8.769 14.5 4.462 12 2 9.5 4.462 6 8.77 6 13.077 6 15.539 7.5 17.385 9 18" />
      <path d="m16 7-2.5 2.5" />
      <path d="M9 2h6" />
    </Icon>
  );
}

/** 王：设置。十字冠 + 冠身 + 底座。 */
export function KingIcon({ size = 16, className }: PieceIconProps) {
  return (
    <Icon size={size} className={className}>
      <path d="M4 20a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
      <path d="m6.7 18-1-1C4.35 15.682 3 14.09 3 12a5 5 0 0 1 4.95-5c1.584 0 2.7.455 4.05 1.818C13.35 7.455 14.466 7 16.05 7A5 5 0 0 1 21 12c0 2.082-1.359 3.673-2.7 5l-1 1" />
      <path d="M10 4h4" />
      <path d="M12 2v6.818" />
    </Icon>
  );
}

/** 兵：新建。圆头 + 收腰 + 底座。 */
export function PawnIcon({ size = 16, className }: PieceIconProps) {
  return (
    <Icon size={size} className={className}>
      <path d="M5 20a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" />
      <path d="m14.5 10 1.5 8" />
      <path d="M7 10h10" />
      <path d="m8 18 1.5-8" />
      <circle cx="12" cy="6" r="4" />
    </Icon>
  );
}