/**
 * 看板图表：修改趋势折线、八维覆盖雷达、修改热力图与知识网络图。
 *
 * 只负责把 BoardView 装配好的数据画成 SVG/DOM；筛选与统计口径仍留在 BoardView。
 * 从 BoardView.tsx 物理拆出，渲染逻辑与属性签名保持不变。
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  BOARD_DIMENSIONS,
  type BoardDimensionId,
  type BoardHeatmapDay,
  type BoardMetrics,
  type BoardTrendPoint,
} from './model.ts';
import {
  NETWORK_HEIGHT,
  NETWORK_LABEL_LIMIT,
  NETWORK_WIDTH,
  networkNodeRadius,
  selectNetworkLabels,
  type NetworkGraph,
} from './network.ts';
import { buildHeatmapMonthLabels, buildHeatmapWeeks } from './calendar.ts';
import styles from './BoardView.module.css';

/** 热力图列宽：10px 格子 + 2px 间距，月份轴按此计算偏移。 */
const HEATMAP_COLUMN = 12;
const HEATMAP_WEEKDAYS = ['一', '', '三', '', '五', '', ''] as const;

const DIMENSION_BY_ID = new Map(BOARD_DIMENSIONS.map((dimension) => [dimension.id, dimension]));

function dateLabel(date: string): string {
  return date.slice(5);
}

/** S4：热力图 5 档深浅；0 篇保持底色。 */
function heatLevelClass(count: number, max: number): string {
  if (count <= 0 || max <= 0) return styles.heatCellLevel0 ?? '';
  const ratio = count / max;
  if (ratio <= 0.25) return styles.heatCellLevel1 ?? '';
  if (ratio <= 0.5) return styles.heatCellLevel2 ?? '';
  if (ratio <= 0.75) return styles.heatCellLevel3 ?? '';
  return styles.heatCellLevel4 ?? '';
}

export function TrendChart({
  modified,
  created,
  days,
}: {
  readonly modified: readonly BoardTrendPoint[];
  readonly created: readonly BoardTrendPoint[] | null;
  readonly days: number;
}) {
  const width = 600;
  const height = 150;
  const pad = 8;
  const all = created === null ? modified : [...modified, ...created];
  const max = Math.max(1, ...all.map((point) => point.count));
  const step = modified.length <= 1 ? 0 : (width - pad * 2) / (modified.length - 1);
  const coords = (points: readonly BoardTrendPoint[]): string =>
    points
      .map((point, index) => {
        const x = pad + step * index;
        const y = height - pad - (point.count / max) * (height - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  const line = coords(modified);
  const createdLine = created === null ? '' : coords(created);
  const area = `M${pad},${height - pad} L${line.split(' ').join(' L')} L${width - pad},${height - pad} Z`;
  const gridLines = [0.25, 0.5, 0.75].map((ratio) => {
    const y = pad + (height - pad * 2) * ratio;
    return `0,${y.toFixed(1)} ${width},${y.toFixed(1)}`;
  });
  const first = modified[0]?.date ?? '';
  const middle = modified[Math.floor(modified.length / 2)]?.date ?? '';
  const last = modified[modified.length - 1]?.date ?? '';

  return (
    <div className={styles.chartWrap}>
      <svg
        className={styles.chart}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`最近 ${days} 天文档修改与新增趋势，峰值 ${max} 篇`}
      >
        {gridLines.map((grid) => (
          <polyline key={grid} className={styles.chartGrid} points={grid} />
        ))}
        <polygon className={styles.chartArea} points={area} />
        <polyline className={styles.chartLine} points={line} />
        {createdLine === '' ? null : (
          <polyline className={styles.chartLineCreated} points={createdLine} />
        )}
      </svg>
      <div className={styles.chartAxis} aria-hidden="true">
        <span>{dateLabel(first)}</span>
        <span>{dateLabel(middle)}</span>
        <span>{dateLabel(last)}</span>
      </div>
    </div>
  );
}

export function RadarChart({ metrics }: { readonly metrics: BoardMetrics }) {
  const size = 260;
  const center = size / 2;
  const radius = 88;
  const byId = new Map(metrics.dimensions.map((dimension) => [dimension.id, dimension]));

  const rings = [25, 50, 75, 100].map((percent) => {
    const points = BOARD_DIMENSIONS.map((_, index) => {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / BOARD_DIMENSIONS.length;
      const r = (radius * percent) / 100;
      return `${(center + Math.cos(angle) * r).toFixed(1)},${(center + Math.sin(angle) * r).toFixed(1)}`;
    });
    return points.join(' ');
  });

  const axes = BOARD_DIMENSIONS.map((dimension, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / BOARD_DIMENSIONS.length;
    return {
      id: dimension.id,
      x1: center,
      y1: center,
      x2: center + Math.cos(angle) * radius,
      y2: center + Math.sin(angle) * radius,
    };
  });

  const vertices = BOARD_DIMENSIONS.map((dimension, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / BOARD_DIMENSIONS.length;
    const coverage = byId.get(dimension.id)?.coverage ?? 0;
    const r = (radius * coverage) / 100;
    return {
      id: dimension.id,
      x: center + Math.cos(angle) * r,
      y: center + Math.sin(angle) * r,
    };
  });

  const labels = BOARD_DIMENSIONS.map((dimension, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / BOARD_DIMENSIONS.length;
    const x = center + Math.cos(angle) * (radius + 20);
    const y = center + Math.sin(angle) * (radius + 20);
    const anchor: 'start' | 'middle' | 'end' =
      Math.cos(angle) > 0.3 ? 'start' : Math.cos(angle) < -0.3 ? 'end' : 'middle';
    return { id: dimension.id, label: dimension.shortLabel, x, y, anchor, color: dimension.color };
  });

  return (
    <svg
      className={styles.radar}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="八维知识覆盖雷达图"
    >
      {rings.map((points) => (
        <polygon key={points} className={styles.radarRing} points={points} />
      ))}
      {axes.map((axis) => (
        <line
          key={axis.id}
          className={styles.radarAxisLine}
          x1={axis.x1}
          y1={axis.y1}
          x2={axis.x2}
          y2={axis.y2}
        />
      ))}
      <polygon
        className={styles.radarArea}
        points={vertices.map((vertex) => `${vertex.x.toFixed(1)},${vertex.y.toFixed(1)}`).join(' ')}
      />
      {vertices.map((vertex) => (
        <circle
          key={vertex.id}
          className={styles.radarVertex}
          cx={vertex.x}
          cy={vertex.y}
          r={2.6}
          style={{ fill: DIMENSION_BY_ID.get(vertex.id)?.color }}
        />
      ))}
      {labels.map((label) => (
        <text
          key={label.id}
          className={styles.radarLabel}
          x={label.x}
          y={label.y}
          textAnchor={label.anchor}
          dominantBaseline="middle"
          style={{ fill: label.color }}
        >
          {label.label}
        </text>
      ))}
    </svg>
  );
}

interface NetworkView {
  readonly scale: number;
  readonly tx: number;
  readonly ty: number;
}

const IDENTITY_NETWORK_VIEW: NetworkView = { scale: 1, tx: 0, ty: 0 };

export function dimensionColor(dimensionId: BoardDimensionId | null): string {
  if (dimensionId === null) return 'var(--ember-text-muted)';
  return DIMENSION_BY_ID.get(dimensionId)?.color ?? 'var(--ember-text-muted)';
}

export interface NetworkChartProps {
  readonly graph: NetworkGraph;
  readonly selectedId: string | null;
  /** 被图例筛掉的节点；只降透明度，不移除，保持布局稳定。 */
  readonly dimmedIds: ReadonlySet<string> | null;
  readonly onSelect: (nodeId: string) => void;
}

/** S5：零依赖 SVG 力导向网络图；滚轮缩放、拖拽平移、点击节点选中。 */
export function NetworkChart({ graph, selectedId, dimmedIds, onSelect }: NetworkChartProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    readonly originX: number;
    readonly originY: number;
  } | null>(null);
  const [view, setView] = useState<NetworkView>(IDENTITY_NETWORK_VIEW);
  const [dragging, setDragging] = useState(false);

  // React 的 onWheel 是根节点上的被动监听，阻止不了页面滚动；这里用原生非被动监听。
  useEffect(() => {
    const element = svgRef.current;
    if (element === null) return;
    const handleWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const pointX = ((event.clientX - rect.left) / rect.width) * NETWORK_WIDTH;
      const pointY = ((event.clientY - rect.top) / rect.height) * NETWORK_HEIGHT;
      setView((current) => {
        const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
        const scale = Math.min(3, Math.max(0.6, current.scale * factor));
        if (scale === current.scale) return current;
        const ratio = scale / current.scale;
        return {
          scale,
          tx: pointX - (pointX - current.tx) * ratio,
          ty: pointY - (pointY - current.ty) * ratio,
        };
      });
    };
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, []);

  function handlePointerDown(event: ReactPointerEvent<SVGSVGElement>): void {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: view.tx,
      originY: view.ty,
    };
    setDragging(true);
  }

  function handlePointerMove(event: ReactPointerEvent<SVGSVGElement>): void {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const scaleX = NETWORK_WIDTH / rect.width;
    const scaleY = NETWORK_HEIGHT / rect.height;
    const offsetX = (event.clientX - drag.startX) * scaleX;
    const offsetY = (event.clientY - drag.startY) * scaleY;
    setView((current) => ({
      ...current,
      tx: drag.originX + offsetX,
      ty: drag.originY + offsetY,
    }));
  }

  function handlePointerEnd(event: ReactPointerEvent<SVGSVGElement>): void {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
  }

  function handleNodeKeyDown(event: ReactKeyboardEvent<SVGGElement>, nodeId: string): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onSelect(nodeId);
  }

  const positions = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node] as const)),
    [graph.nodes],
  );
  const maxWeight = useMemo(
    () => Math.max(1, ...graph.nodes.map((node) => node.weight)),
    [graph.nodes],
  );
  const visibleIds = useMemo(() => {
    if (dimmedIds === null) return null;
    const visible = new Set<string>();
    for (const node of graph.nodes) {
      if (!dimmedIds.has(node.id)) visible.add(node.id);
    }
    return visible;
  }, [dimmedIds, graph.nodes]);
  const labelled = useMemo(
    () =>
      selectNetworkLabels(graph.nodes, {
        limit: NETWORK_LABEL_LIMIT,
        selectedId,
        visibleIds,
      }),
    [graph.nodes, selectedId, visibleIds],
  );

  return (
    <div className={styles.networkWrap}>
      <div className={styles.networkToolbar}>
        <span className={styles.networkHint}>滚轮缩放 · 拖拽平移 · 点击节点查看详情</span>
        <span className={styles.networkZoom} aria-live="polite">
          {Math.round(view.scale * 100)}%
        </span>
        <button
          type="button"
          className={styles.networkReset}
          onClick={() => setView(IDENTITY_NETWORK_VIEW)}
        >
          复位
        </button>
      </div>
      <svg
        ref={svgRef}
        className={`${styles.networkSvg} ${dragging ? styles.networkSvgDragging : ''}`}
        viewBox={`0 0 ${NETWORK_WIDTH} ${NETWORK_HEIGHT}`}
        role="img"
        aria-label={`知识网络图，${graph.nodes.length} 个节点，${graph.edges.length} 条连接`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        <g transform={`translate(${view.tx.toFixed(1)} ${view.ty.toFixed(1)}) scale(${view.scale})`}>
          {graph.edges.map((edge) => {
            const source = positions.get(edge.source);
            const target = positions.get(edge.target);
            if (source === undefined || target === undefined) return null;
            const dimmed =
              dimmedIds !== null && (dimmedIds.has(edge.source) || dimmedIds.has(edge.target));
            return (
              <line
                key={`${edge.source}\u0000${edge.target}`}
                className={`${styles.networkEdge} ${dimmed ? styles.networkEdgeDimmed : ''}`}
                x1={source.x}
                y1={source.y}
                x2={target.x}
                y2={target.y}
                strokeOpacity={Math.min(0.7, 0.22 + edge.weight * 0.12)}
              />
            );
          })}
          {graph.nodes.map((node) => {
            const radius = networkNodeRadius(node, maxWeight);
            const selected = node.id === selectedId;
            const showLabel = selected || labelled.has(node.id);
            const dimmed = dimmedIds !== null && dimmedIds.has(node.id);
            return (
              <g
                key={node.id}
                className={`${styles.networkNode} ${dimmed ? styles.networkNodeDimmed : ''}`}
                transform={`translate(${node.x} ${node.y})`}
                role="button"
                tabIndex={0}
                aria-label={`${node.label}，${node.degree} 条连接，${node.documentCount} 篇文档`}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => onSelect(node.id)}
                onKeyDown={(event) => handleNodeKeyDown(event, node.id)}
              >
                {node.isolated ? (
                  <circle className={styles.networkIsolated} r={radius + 4} />
                ) : null}
                <circle
                  className={`${styles.networkDot} ${selected ? styles.networkDotSelected : ''}`}
                  r={radius}
                  style={{ fill: dimensionColor(node.dimensionId) }}
                />
                {showLabel ? (
                  <text className={styles.networkLabel} y={-(radius + 6)} textAnchor="middle">
                    {node.label}
                  </text>
                ) : null}
                <title>{`${node.label} · ${node.degree} 条连接 · ${node.documentCount} 篇文档`}</title>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

export interface HeatmapChartProps {
  readonly cells: readonly BoardHeatmapDay[];
  readonly days: number;
  readonly activeDate: string | null;
  readonly onToggleDate: (date: string) => void;
}

/** S4：修改热力图卡片；周分组与月份轴在组件内按日期桶派生。 */
export function HeatmapChart({ cells, days, activeDate, onToggleDate }: HeatmapChartProps) {
  const weeks = useMemo(() => buildHeatmapWeeks(cells), [cells]);
  const max = useMemo(() => Math.max(0, ...cells.map((day) => day.count)), [cells]);
  const months = useMemo(() => buildHeatmapMonthLabels(weeks), [weeks]);

  return (
    <section className={`${styles.card} ${styles.cardHeatmap}`} aria-label={`最近 ${days} 天修改热力图`}>
      <div className={styles.cardHeader}>
        <div>
          <h2 className={styles.cardTitle}>修改热力图</h2>
          <p className={styles.cardSub}>最近 {days} 天 · 点击日期筛选</p>
        </div>
        <span className={styles.heatmapLegend} aria-hidden="true">
          少
          <span className={`${styles.heatSwatch} ${styles.heatCellLevel0}`} />
          <span className={`${styles.heatSwatch} ${styles.heatCellLevel1}`} />
          <span className={`${styles.heatSwatch} ${styles.heatCellLevel2}`} />
          <span className={`${styles.heatSwatch} ${styles.heatCellLevel3}`} />
          <span className={`${styles.heatSwatch} ${styles.heatCellLevel4}`} />
          多
        </span>
      </div>
      <div className={styles.heatmapScroll}>
        <div className={styles.heatmapInner}>
          <div className={styles.heatmapMonths} aria-hidden="true">
            {months.map((month) => (
              <span
                key={`${month.index}-${month.label}`}
                className={styles.heatmapMonth}
                style={{ left: `${month.index * HEATMAP_COLUMN}px` }}
              >
                {month.label}
              </span>
            ))}
          </div>
          <div className={styles.heatmapBody}>
            <div className={styles.heatmapWeekdays} aria-hidden="true">
              {HEATMAP_WEEKDAYS.map((label, index) => (
                <span key={index}>{label}</span>
              ))}
            </div>
            <div className={styles.heatmapGrid} role="grid" aria-label={`最近 ${days} 天修改热力图`}>
              {weeks.map((week, weekIndex) => (
                <div className={styles.heatmapWeek} key={weekIndex}>
                  {week.map((day, dayIndex) =>
                    day === null ? (
                      <span
                        key={dayIndex}
                        className={styles.heatCellBlank}
                        aria-hidden="true"
                      />
                    ) : (
                      <button
                        key={day.date}
                        type="button"
                        className={`${styles.heatCell} ${heatLevelClass(
                          day.count,
                          max,
                        )} ${activeDate === day.date ? styles.heatCellActive : ''}`}
                        aria-label={`${day.date}，${day.count} 篇修改`}
                        aria-pressed={activeDate === day.date}
                        title={`${day.date} · ${day.count} 篇修改`}
                        onClick={() => onToggleDate(day.date)}
                      />
                    ),
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
