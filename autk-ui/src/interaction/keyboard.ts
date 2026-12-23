/** Index for roving focus. Leave unrelated keys to the host or browser. */
export function navigationIndex(
  key: string,
  current: number,
  count: number,
  axis: 'horizontal' | 'vertical' = 'horizontal',
) {
  if (count < 1) return;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === (axis === 'horizontal' ? 'ArrowRight' : 'ArrowDown')) return (current + 1) % count;
  if (key === (axis === 'horizontal' ? 'ArrowLeft' : 'ArrowUp')) return (current + count - 1) % count;
}
