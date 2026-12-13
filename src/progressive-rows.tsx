import { memo, useEffect, useState, type ReactNode } from 'react';

export const rowBatchSize = 10;

interface RowProps<T> {
  items: T[];
  renderItem: (item: T, index: number) => ReactNode;
  start?: number;
}

function Batch<T>({ items, renderItem, start = 0 }: RowProps<T>) {
  return (
    <>{items.slice(start, start + rowBatchSize).map((item, i) => renderItem(item, start + i))}</>
  );
}

// 传入完整数组和偏移量，让已有批次跳过切片和逐行创建 JSX。
export const RowBatch = memo(Batch) as typeof Batch;

/** 展开时立即显示首批，后续每帧追加一批，收起卸载时取消排队的更新。 */
export function ProgressiveRows<T>({ items, renderItem, start = 0 }: RowProps<T>) {
  const [batches, setBatches] = useState(1);
  const total = Math.ceil((items.length - start) / rowBatchSize);
  useEffect(() => {
    if (batches >= total) return;
    const frame = requestAnimationFrame(() => setBatches((count) => count + 1));
    return () => cancelAnimationFrame(frame);
  }, [batches, total]);
  return (
    <>
      {Array.from({ length: Math.min(batches, total) }, (_, index) => (
        <RowBatch
          key={index}
          items={items}
          renderItem={renderItem}
          start={start + index * rowBatchSize}
        />
      ))}
    </>
  );
}
