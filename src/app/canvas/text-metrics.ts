/** 可见字符数：去掉所有空白后计长度；与旧实现语义一致。 */
export function countVisibleChars(text: string): number {
  return text.replace(/\s+/g, '').length;
}