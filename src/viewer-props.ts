import type { ReactNode } from 'react';
export interface ViewerProps {
  natural: { width: number; height: number };
  children: ReactNode;
  onDismiss: () => void;
  onLongPress?: () => void;
  onSwipe?: (direction: -1 | 1) => void;
}
