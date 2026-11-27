import { useCallback, useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";

function clampWidth(value: number, minWidth: number, maxWidth: number): number {
  return Math.min(maxWidth, Math.max(minWidth, Math.round(value)));
}

function readStoredWidth(
  storageKey: string,
  defaultWidth: number,
  minWidth: number,
  maxWidth: number,
): number {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return defaultWidth;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      return defaultWidth;
    }
    return clampWidth(parsed, minWidth, maxWidth);
  } catch {
    return defaultWidth;
  }
}

export interface ResizableWidthControl {
  readonly width: number;
  readonly isDragging: boolean;
  readonly startResize: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly adjustBy: (delta: number) => void;
  readonly resetWidth: () => void;
}

export function useResizableWidth(
  storageKey: string,
  defaultWidth: number,
  minWidth: number,
  maxWidth: number,
): ResizableWidthControl {
  const [width, setWidth] = useState<number>(() =>
    readStoredWidth(storageKey, defaultWidth, minWidth, maxWidth),
  );
  const [dragOrigin, setDragOrigin] = useState<{
    readonly startX: number;
    readonly startWidth: number;
  } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, String(width));
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }, [storageKey, width]);

  useEffect(() => {
    if (!dragOrigin) {
      return;
    }
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handlePointerMove = (moveEvent: PointerEvent): void => {
      const delta = moveEvent.clientX - dragOrigin.startX;
      setWidth(clampWidth(dragOrigin.startWidth + delta, minWidth, maxWidth));
    };

    const handlePointerUp = (): void => {
      setDragOrigin(null);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);

    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [dragOrigin, maxWidth, minWidth]);

  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      setDragOrigin({ startX: event.clientX, startWidth: width });
    },
    [width],
  );

  const adjustBy = useCallback(
    (delta: number): void => {
      setWidth((current) => clampWidth(current + delta, minWidth, maxWidth));
    },
    [maxWidth, minWidth],
  );

  const resetWidth = useCallback((): void => {
    setWidth(defaultWidth);
  }, [defaultWidth]);

  return {
    width,
    isDragging: dragOrigin !== null,
    startResize,
    adjustBy,
    resetWidth,
  };
}
