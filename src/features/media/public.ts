/** features/media 对 app 暴露的公共入口；不转出媒体面板等 UI 内部实现。 */
export {
  baseFileName,
  initialReadingRecord,
  readingFormatForPath,
} from './reading-record.ts';
export { mediaDisplayTitle } from './media-display-title.ts';
export { mediaLoadErrorMessage } from './media-playback.ts';
export { docViewerFor } from './doc-viewer.ts';
export { formatBytes, formatTime } from './media-format.ts';
export { mapMediaErrorCode, type MediaErrorMessage } from './media-errors.ts';
export {
  createDocViewerState,
  docViewerReducer,
  type DocViewerAction,
  type DocViewerState,
  type DocViewerTarget,
} from './doc-viewer-reducer.ts';
