import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

interface TooltipProps {
  readonly content: string;
  readonly children: ReactNode;
  readonly delayMs?: number;
}

interface TooltipCoords {
  readonly left: number;
  readonly top: number;
  readonly placement: "top" | "bottom";
}

function measureTrigger(element: HTMLElement): TooltipCoords {
  const rect = element.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const horizontalMargin = viewportWidth >= 280 ? 140 : viewportWidth / 2;
  const centerX = rect.left + rect.width / 2;
  const clampedLeft = Math.min(
    Math.max(centerX, horizontalMargin),
    viewportWidth - horizontalMargin,
  );
  if (rect.top < 76) {
    return { left: clampedLeft, top: rect.bottom + 8, placement: "bottom" };
  }
  return { left: clampedLeft, top: rect.top - 8, placement: "top" };
}

export function Tooltip({
  content,
  children,
  delayMs = 120,
}: TooltipProps): ReactNode {
  const trimmed = content.trim();
  const [coords, setCoords] = useState<TooltipCoords | null>(null);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const tooltipId = useId();

  const clearOpenTimer = useCallback((): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const openNow = useCallback((): void => {
    if (!triggerRef.current || trimmed === "") {
      return;
    }
    setCoords(measureTrigger(triggerRef.current));
  }, [trimmed]);

  const scheduleOpen = useCallback((): void => {
    clearOpenTimer();
    if (trimmed === "") {
      return;
    }
    if (delayMs <= 0) {
      openNow();
      return;
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      openNow();
    }, delayMs);
  }, [clearOpenTimer, delayMs, openNow, trimmed]);

  const closeTooltip = useCallback((): void => {
    clearOpenTimer();
    setCoords(null);
  }, [clearOpenTimer]);

  useEffect(() => {
    return () => clearOpenTimer();
  }, [clearOpenTimer]);

  useEffect(() => {
    if (!coords) {
      return;
    }
    const handleDismiss = (): void => {
      closeTooltip();
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        closeTooltip();
      }
    };
    window.addEventListener("scroll", handleDismiss, true);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("scroll", handleDismiss, true);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [coords, closeTooltip]);

  if (trimmed === "") {
    return children;
  }

  return (
    <>
      <span
        ref={triggerRef}
        className="tooltip-trigger"
        onMouseEnter={scheduleOpen}
        onMouseLeave={closeTooltip}
        onFocus={openNow}
        onBlur={closeTooltip}
        aria-describedby={coords ? tooltipId : undefined}
      >
        {children}
      </span>
      {coords
        ? createPortal(
            <div
              id={tooltipId}
              role="tooltip"
              className={
                coords.placement === "top"
                  ? "ui-tooltip ui-tooltip-top"
                  : "ui-tooltip ui-tooltip-bottom"
              }
              style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
            >
              {trimmed}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
