import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDownIcon, MoreHorizontalIcon } from "./Icons";

export interface ActionMenuItem {
  readonly id: string;
  readonly label: string;
  readonly onSelect?: () => void;
  readonly href?: string;
  readonly tone?: "default" | "danger";
  readonly disabled?: boolean;
  readonly active?: boolean;
}

interface ActionMenuProps {
  readonly label?: string;
  readonly ariaLabel?: string;
  readonly items: readonly ActionMenuItem[];
  readonly icon?: ReactNode;
  readonly compact?: boolean;
  readonly align?: "left" | "right";
  readonly direction?: "down" | "up";
  readonly triggerClassName?: string;
}

interface MenuCoords {
  readonly top: number;
  readonly left: number;
}

const viewportMarginPx = 8;
const menuOffsetPx = 4;

export function ActionMenu({
  label = "Actions",
  ariaLabel,
  items,
  icon,
  compact = false,
  align = "right",
  direction = "down",
  triggerClassName,
}: ActionMenuProps): ReactNode {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }

    const triggerElement = triggerRef.current;
    if (!triggerElement) {
      return;
    }

    const triggerRect = triggerElement.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth || 184;
    const menuHeight = menuRef.current?.offsetHeight || 110;
    const viewportWidth = window.innerWidth || 1280;
    const viewportHeight = window.innerHeight || 800;

    const rawLeft =
      align === "left" ? triggerRect.left : triggerRect.right - menuWidth;
    const maxLeft = Math.max(viewportMarginPx, viewportWidth - menuWidth - viewportMarginPx);
    const left = Math.max(viewportMarginPx, Math.min(rawLeft, maxLeft));

    const fitsBelow =
      triggerRect.bottom + menuOffsetPx + menuHeight <= viewportHeight - viewportMarginPx;
    const fitsAbove = triggerRect.top - menuOffsetPx - menuHeight >= viewportMarginPx;
    const openUpward = direction === "up" || (!fitsBelow && fitsAbove);

    const maxTop = Math.max(viewportMarginPx, viewportHeight - menuHeight - viewportMarginPx);
    const rawTop = openUpward
      ? triggerRect.top - menuOffsetPx - menuHeight
      : triggerRect.bottom + menuOffsetPx;
    const top = Math.max(viewportMarginPx, Math.min(rawTop, maxTop));

    setCoords({ top, left });
  }, [align, direction, isOpen, items.length]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handlePointerDown = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) {
        return;
      }
      if (
        triggerRef.current?.contains(event.target) ||
        menuRef.current?.contains(event.target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setIsOpen(false);
      }
    };

    const handleScroll = (event: Event): void => {
      if (
        event.target instanceof Node &&
        menuRef.current?.contains(event.target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    const handleResize = (): void => {
      setIsOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    window.addEventListener("scroll", handleScroll, { capture: true });
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("scroll", handleScroll, { capture: true });
      window.removeEventListener("resize", handleResize);
    };
  }, [isOpen]);

  if (items.length === 0) {
    return null;
  }

  const baseTriggerClass = compact
    ? "btn action-menu-trigger action-menu-trigger-compact"
    : "btn action-menu-trigger";
  const resolvedTriggerClass = triggerClassName
    ? `${triggerClassName} action-menu-trigger`
    : baseTriggerClass;

  const accessibleMenuName = ariaLabel ?? label;

  const menuPopover = isOpen
    ? createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={accessibleMenuName}
          className="action-menu-popover action-menu-popover-fixed"
          style={
            coords
              ? { top: `${coords.top}px`, left: `${coords.left}px` }
              : { visibility: "hidden", top: "0px", left: "0px" }
          }
          onClick={(event) => event.stopPropagation()}
        >
          {items.map((item) => {
            const itemClasses = [
              "action-menu-item",
              item.tone === "danger" ? "action-menu-item-danger" : "",
              item.active ? "action-menu-item-active" : "",
            ]
              .filter(Boolean)
              .join(" ");

            if (item.href) {
              return (
                <a
                  key={item.id}
                  role="menuitem"
                  href={item.href}
                  target="_blank"
                  rel="noreferrer"
                  className={itemClasses}
                  onClick={() => {
                    setIsOpen(false);
                    item.onSelect?.();
                  }}
                >
                  {item.label}
                </a>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className={itemClasses}
                disabled={item.disabled}
                onClick={() => {
                  setIsOpen(false);
                  item.onSelect?.();
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>,
        document.body,
      )
    : null;

  return (
    <div
      className="action-menu"
      onClick={(event) => event.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        className={resolvedTriggerClass}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        onClick={() => setIsOpen((current) => !current)}
      >
        {compact ? (
          icon ?? <MoreHorizontalIcon />
        ) : (
          <>
            {icon}
            <span>{label}</span>
            <ChevronDownIcon />
          </>
        )}
      </button>

      {menuPopover}
    </div>
  );
}
