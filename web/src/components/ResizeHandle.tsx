import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";

interface ResizeHandleProps {
  readonly label: string;
  readonly width: number;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly isDragging?: boolean;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onStep: (delta: number) => void;
  readonly onReset: () => void;
}

const resizeKeyStepPx = 20;

export function ResizeHandle({
  label,
  width,
  minWidth,
  maxWidth,
  isDragging = false,
  onPointerDown,
  onStep,
  onReset,
}: ResizeHandleProps): ReactNode {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      tabIndex={0}
      title="Drag to resize · Double-click to reset"
      className={isDragging ? "resize-handle resize-handle-active" : "resize-handle"}
      onPointerDown={onPointerDown}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          onStep(-resizeKeyStepPx);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          onStep(resizeKeyStepPx);
        } else if (event.key === "Home") {
          event.preventDefault();
          onReset();
        }
      }}
    />
  );
}
