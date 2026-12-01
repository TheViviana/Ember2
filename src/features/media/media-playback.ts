/**
 * CR-20261119-24：媒体播放支持判定与文案（纯函数，零 React / 零 IPC）。
 *
 * 复核修订口径：**`canPlayType` 不作拒绝依据**——对 mov/mp4 恒返回 "maybe"，
 * 区分不了 H.264 与 ProRes/HEVC；它只做能力预提示。真正判定走元素 `error`
 * 事件 + `media.error.code`，文案绑在 error 上，不静默、不误杀。
 */

/** 容器可识别但编码不支持（ProRes/HEVC 等）时的固定文案。 */
export const CONTAINER_ONLY_MESSAGE = '容器已识别，此编码暂不支持';

/** 通用媒体加载失败文案（非编码类 error）。 */
export const MEDIA_LOAD_FAILED_MESSAGE = '媒体加载失败';

const MEDIA_ERROR_CODE_DECODE = 3;
const MEDIA_ERROR_CODE_SRC_NOT_SUPPORTED = 4;

/**
 * 元素 `error` 事件 → 用户文案：
 * - `MEDIA_ERR_SRC_NOT_SUPPORTED(4)` / `MEDIA_ERR_DECODE(3)` → 容器文案（编码不支持）；
 * - 其余（ABORT / NETWORK / 未知）→ 通用「媒体加载失败」。
 */
export function mediaLoadErrorMessage(errorCode: number | null | undefined): string {
  if (
    errorCode === MEDIA_ERROR_CODE_SRC_NOT_SUPPORTED ||
    errorCode === MEDIA_ERROR_CODE_DECODE
  ) {
    return CONTAINER_ONLY_MESSAGE;
  }
  return MEDIA_LOAD_FAILED_MESSAGE;
}
