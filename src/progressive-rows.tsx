import { useEffect, useState, type ReactNode } from 'react';

const batchSize = 10;

/** 展开时立即显示首批，后续每帧追加一批，收起卸载时取消排队的更新。 */
export function ProgressiveRows<T>({
  items,
  renderItem,
}: {
  items: T[];
  renderItem: (item: T, index: number) => ReactNode;
}) {
  const [limit, setLimit] = useState(batchSize);
  useEffect(() => {
    if (limit >= items.length) return;
    const frame = requestAnimationFrame(() => setLimit((count) => count + batchSize));
    return () => cancelAnimationFrame(frame);
  }, [limit, items.length]);
  return <>{items.slice(0, limit).map(renderItem)}</>;
}
