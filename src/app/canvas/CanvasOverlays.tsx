/**
 * 画布浮层组装：右键菜单、拉线菜单、各类弹窗与内联编辑覆盖层。
 *
 * 从 CanvasView.tsx 物理拆出：只搬移弹窗装配与 Props 传递，不改任何交互语义。
 * 所有状态与回调仍由 CanvasView 持有并注入。
 */
import type { Dispatch, ReactNode } from 'react';
import type { AiPromptPreview } from './prompt-preview.ts';
import type { CanvasEngine } from './engine.ts';
import type { ChainPlan } from './chain-plan.ts';
import {
  CanvasConnectionMenu,
  CanvasContextMenu,
  CanvasEdgeLabelInput,
  CanvasEditOverlay,
  CanvasModelMenu,
  type CanvasMenu,
  type CanvasModelChoices,
  type CanvasModelPickerState,
  type CanvasOverlayRect,
  type CanvasEditState,
  type ConnectionMenuState,
} from './CanvasMenus.tsx';
import { CanvasAiContextDialog } from './CanvasAiContextDialog.tsx';
import { ChainPreflightDialog } from './ChainPreflightDialog.tsx';
import { CanvasPromptPreviewDialog } from './CanvasPromptPreviewDialog.tsx';
import { PromptEditorWindow } from './PromptEditorWindow.tsx';
import { SplitRerunConfirmDialog } from './SplitRerunConfirmDialog.tsx';
import { DocViewerOverlay } from '../panels/media/DocViewerOverlay.tsx';
import type { DocViewerAction, DocViewerState } from '../../features/media/doc-viewer-reducer.ts';
import type { SplitConfirmState } from './use-canvas-ai-runs.ts';
import type { RetryBlockConfirm } from './split-rerun-confirm.ts';
import type { TreeNode } from '../tree/build-tree.ts';
import { hasOutsideNodeLabel, nodeOutsideLabelLayout, nodeScreenPosition, nodeSizeOf } from './node-layout.ts';

/** C0-D：文本铺满节点；独立标题只覆盖外标题所在行。 */
function editOverlayRect(
  nodeId: string,
  nodeX: number,
  nodeY: number,
  engine: CanvasEngine,
): CanvasOverlayRect {
  const transform = engine.getTransform();
  const current = engine.getNodeViews().find((node) => node.id === nodeId);
  if (current !== undefined && hasOutsideNodeLabel(current)) {
    const label = nodeOutsideLabelLayout(current, transform);
    const point = nodeScreenPosition(label, transform);
    const fontSize = (label.fontSize ?? 13) * transform.scale;
    return { left: point.x, top: point.y, width: label.width * transform.scale, height: fontSize * 1.2, fontSize, title: true };
  }
  // 媒体节点没有外标题时，文件名就在卡片底部页脚：编辑框贴住页脚，而不是铺满整张卡片。
  if (current !== undefined && current.media !== undefined) {
    const size = nodeSizeOf(current);
    const { tx, ty, scale, originX, originY } = transform;
    const fontSize = Math.max(9, 10 * scale);
    const height = Math.max(12, fontSize * 1.4);
    return {
      left: (nodeX + originX) * scale + tx + 12 * scale,
      top: (nodeY + originY + size.h - 8) * scale + ty - height,
      width: Math.max(40, (size.w - 64) * scale),
      height,
      fontSize,
      title: true,
      mono: true,
    };
  }
  const { tx, ty, scale, originX, originY } = transform;
  const size = nodeSizeOf(current ?? {});
  return {
    left: (nodeX + originX) * scale + tx,
    top: (nodeY + originY) * scale + ty,
    width: size.w * scale,
    height: size.h * scale,
  };
}

export interface CanvasOverlaysProps {
  // 右键菜单
  readonly menu: CanvasMenu | null;
  readonly onMenuAction: (action: string) => void;
  readonly docTree: readonly TreeNode[];
  readonly mediaTree: readonly TreeNode[];
  readonly onPickDoc: (path: string) => void;
  readonly onPickMedia: (path: string) => void;
  readonly readOnly: boolean;
  readonly runningAiNodeId: string | null;
  readonly menuAccelerators: Readonly<Record<string, string>>;
  readonly onMenuEnter: () => void;
  readonly onMenuLeave: () => void;
  readonly onMenuClose: () => void;
  // 拉线落空菜单
  readonly connectionMenu: ConnectionMenuState | null;
  readonly onChooseConnectionText: () => void;
  readonly onChooseConnectionAi: () => void;
  readonly onChooseConnectionSplit: () => void;
  readonly onChooseConnectionMerge: () => void;
  readonly onChooseConnectionRoute: () => void;
  readonly onChooseConnectionFetch: () => void;
  readonly onChooseConnectionArticle: () => void;
  readonly onPickConnectionDoc: (path: string) => void;
  readonly onConnectionMenuEnter: () => void;
  readonly onConnectionMenuLeave: () => void;
  readonly onConnectionMenuClose: () => void;
  // 画布 AI 背景
  readonly canvasContextEdit: { readonly value: string } | null;
  readonly onSaveCanvasContext: (value: string) => void;
  readonly onCancelCanvasContext: () => void;
  // 整链预检
  readonly chainPlan: ChainPlan | null;
  readonly chainBusy: boolean;
  readonly onChainCancel: () => void;
  readonly onChainConfirm: () => void;
  // System Prompt 预览
  readonly promptPreview: AiPromptPreview | null;
  readonly onClosePromptPreview: () => void;
  // 连线标签
  readonly edgeLabelEdit: {
    readonly edgeId: string;
    readonly x: number;
    readonly y: number;
    readonly value: string;
  } | null;
  readonly onCommitEdgeLabel: (label: string) => void;
  readonly onCancelEdgeLabel: () => void;
  // 连线样式浮层
  readonly edgeStyleElement: ReactNode;
  // 文本 / 提示词编辑
  readonly editing: CanvasEditState | null;
  readonly engine: CanvasEngine | null;
  readonly onCommitEdit: (label: string) => void;
  readonly onCommitText: (text: string) => void;
  readonly onCommitPrompt: (text: string) => boolean;
  readonly onCancelEdit: () => void;
  // AI 模型选择
  readonly modelPicker: CanvasModelPickerState | null;
  readonly pickerLayout: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly maxHeight: number;
  } | null;
  readonly modelChoices: CanvasModelChoices;
  readonly pickerValue: string;
  readonly onPickModel: (model: string) => void;
  readonly onCloseModelPicker: () => void;
  // 文档预览
  readonly docViewer: DocViewerState;
  readonly dispatchDocViewer: Dispatch<DocViewerAction>;
  // 分块重跑 / 单块重试确认
  readonly splitConfirm: SplitConfirmState | null;
  readonly onCancelSplitRerun: () => void;
  readonly onConfirmSplitRerun: () => void;
  readonly retryConfirm: RetryBlockConfirm | null;
  readonly onCancelRetryBlock: () => void;
  readonly onConfirmRetryBlock: () => void;
}

export function CanvasOverlays(props: CanvasOverlaysProps) {
  const {
    menu,
    onMenuAction,
    docTree,
    mediaTree,
    onPickDoc,
    onPickMedia,
    readOnly,
    runningAiNodeId,
    menuAccelerators,
    onMenuEnter,
    onMenuLeave,
    onMenuClose,
    connectionMenu,
    onChooseConnectionText,
    onChooseConnectionAi,
    onChooseConnectionSplit,
    onChooseConnectionMerge,
    onChooseConnectionRoute,
    onChooseConnectionFetch,
    onChooseConnectionArticle,
    onPickConnectionDoc,
    onConnectionMenuEnter,
    onConnectionMenuLeave,
    onConnectionMenuClose,
    canvasContextEdit,
    onSaveCanvasContext,
    onCancelCanvasContext,
    chainPlan,
    chainBusy,
    onChainCancel,
    onChainConfirm,
    promptPreview,
    onClosePromptPreview,
    edgeLabelEdit,
    onCommitEdgeLabel,
    onCancelEdgeLabel,
    edgeStyleElement,
    editing,
    engine,
    onCommitEdit,
    onCommitText,
    onCommitPrompt,
    onCancelEdit,
    modelPicker,
    pickerLayout,
    modelChoices,
    pickerValue,
    onPickModel,
    onCloseModelPicker,
    docViewer,
    dispatchDocViewer,
    splitConfirm,
    onCancelSplitRerun,
    onConfirmSplitRerun,
    retryConfirm,
    onCancelRetryBlock,
    onConfirmRetryBlock,
  } = props;

  return (
    <>
      {/* C0-D：右键菜单 */}
      {menu !== null ? (
        <CanvasContextMenu
          menu={menu}
          onAction={onMenuAction}
          docTree={docTree}
          mediaTree={mediaTree}
          onPickDoc={onPickDoc}
          onPickMedia={onPickMedia}
          readOnly={readOnly}
          runningAiNodeId={runningAiNodeId}
          accelerators={menuAccelerators}
          onMenuEnter={onMenuEnter}
          onMenuLeave={onMenuLeave}
          onClose={onMenuClose}
        />
      ) : null}
      {/* N4：拉线落空 → 新建节点并连边 */}
      {connectionMenu !== null ? (
        <CanvasConnectionMenu
          menu={connectionMenu}
          onChooseText={onChooseConnectionText}
          onChooseAi={onChooseConnectionAi}
          onChooseSplit={onChooseConnectionSplit}
          onChooseMerge={onChooseConnectionMerge}
          onChooseRoute={onChooseConnectionRoute}
          onChooseFetch={onChooseConnectionFetch}
          onChooseArticle={onChooseConnectionArticle}
          docTree={docTree}
          onPickDoc={onPickConnectionDoc}
          readOnly={readOnly}
          onMenuEnter={onConnectionMenuEnter}
          onMenuLeave={onConnectionMenuLeave}
          onClose={onConnectionMenuClose}
        />
      ) : null}
      {/* 画布级 AI 背景 */}
      {canvasContextEdit !== null ? (
        <CanvasAiContextDialog
          value={canvasContextEdit.value}
          readOnly={readOnly}
          onSave={onSaveCanvasContext}
          onCancel={onCancelCanvasContext}
        />
      ) : null}
      {chainPlan !== null ? (
        <ChainPreflightDialog
          plan={chainPlan}
          busy={chainBusy}
          onCancel={onChainCancel}
          onConfirm={onChainConfirm}
        />
      ) : null}
      {/* AI 节点 System Prompt 预览 */}
      {promptPreview !== null ? (
        <CanvasPromptPreviewDialog preview={promptPreview} onClose={onClosePromptPreview} />
      ) : null}
      {/* 连线状态/标签内联输入 */}
      {edgeLabelEdit !== null ? (
        <CanvasEdgeLabelInput
          key={edgeLabelEdit.edgeId}
          left={edgeLabelEdit.x}
          top={edgeLabelEdit.y}
          defaultValue={edgeLabelEdit.value}
          onCommit={onCommitEdgeLabel}
          onCancel={onCancelEdgeLabel}
        />
      ) : null}
      {/* 连线样式浮层 */}
      {edgeStyleElement}
      {/* C0-D：文本编辑覆盖层；提示词改为独立可缩放浮窗 */}
      {editing !== null && engine !== null ? (
        editing.kind === 'prompt' ? (
          <PromptEditorWindow
            key={editing.nodeId}
            initialText={editing.text ?? ''}
            onClose={onCommitPrompt}
          />
        ) : (
          <CanvasEditOverlay
            key={`${editing.nodeId}:${editing.kind ?? 'label'}`}
            editing={editing}
            rect={editOverlayRect(editing.nodeId, editing.nodeX, editing.nodeY, engine)}
            onCommitLabel={onCommitEdit}
            onCommitText={onCommitText}
            onCommitPrompt={onCommitPrompt}
            onCancel={onCancelEdit}
          />
        )
      ) : null}
      {/* 2026-11-23：AI 节点模型原位下拉（锚定模型框，不再铺满节点） */}
      {modelPicker !== null && pickerLayout !== null ? (
        <CanvasModelMenu
          left={pickerLayout.left}
          top={pickerLayout.top}
          width={pickerLayout.width}
          maxHeight={pickerLayout.maxHeight}
          choices={modelChoices}
          value={pickerValue}
          onPick={onPickModel}
          onClose={onCloseModelPicker}
        />
      ) : null}
      {docViewer.viewer !== null ? (
        <DocViewerOverlay
          viewer={docViewer.viewer}
          token={docViewer.token}
          failed={docViewer.failed}
          onLoaded={() => dispatchDocViewer({ type: 'DOC_LOADED', token: docViewer.token })}
          onTimeout={() => dispatchDocViewer({ type: 'DOC_TIMEOUT', token: docViewer.token })}
          onClose={() => dispatchDocViewer({ type: 'CLOSE_DOC' })}
        />
      ) : null}
      {splitConfirm !== null ? (
        <SplitRerunConfirmDialog
          message={splitConfirm.message}
          onCancel={onCancelSplitRerun}
          onConfirm={onConfirmSplitRerun}
        />
      ) : null}
      {retryConfirm !== null ? (
        <SplitRerunConfirmDialog
          title="确认重试"
          confirmLabel="继续重试"
          message={retryConfirm.message}
          onCancel={onCancelRetryBlock}
          onConfirm={onConfirmRetryBlock}
        />
      ) : null}
    </>
  );
}
