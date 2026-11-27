import type { ReactNode } from "react";

interface IconProps {
  readonly className?: string;
}

const baseProps = {
  width: 15,
  height: 15,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function InboxIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <path d="M2.5 9.5h3l1.2 1.8h2.6l1.2-1.8h3" />
      <path d="M3.4 3.5h9.2l1.4 6v3.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V9.5l1.4-6Z" />
    </svg>
  );
}

export function RadarIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="8" cy="8" r="6" />
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 8l4.2-4.2" />
    </svg>
  );
}

export function TicketIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <rect x="2.2" y="3" width="11.6" height="10" rx="1.5" />
      <path d="M5.5 6.5h5M5.5 9.5h3.5" />
    </svg>
  );
}

export function GitBranchIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" />
      <path d="M4.5 5v6M4.5 10c0-2.5 7-1.5 7-3" />
    </svg>
  );
}

export function ChartIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <path d="M2.5 13.5h11" />
      <path d="M4.5 13.5V9M8 13.5V5M11.5 13.5V7" />
    </svg>
  );
}

export function SweepIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <path d="M3 13l4.5-4.5" />
      <path d="M9.5 2.5l4 4-5.5 5.5-4-4 5.5-5.5Z" />
    </svg>
  );
}

export function ArchiveIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <rect x="2" y="3" width="12" height="3" rx="0.8" />
      <path d="M3.2 6v6.5a1 1 0 0 0 1 1h7.6a1 1 0 0 0 1-1V6" />
      <path d="M6.5 9h3" />
    </svg>
  );
}

export function SearchIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L13.8 13.8" />
    </svg>
  );
}

export function BellIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <path d="M4.5 6.5a3.5 3.5 0 0 1 7 0c0 3 1.3 4.2 1.8 4.8H2.7c.5-.6 1.8-1.8 1.8-4.8Z" />
      <path d="M6.5 13a1.5 1.5 0 0 0 3 0" />
    </svg>
  );
}

export function SunIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 2v1.4M8 12.6V14M2 8h1.4M12.6 8H14M3.8 3.8l1 1M11.2 11.2l1 1M12.2 3.8l-1 1M4.8 11.2l-1 1" />
    </svg>
  );
}

export function MoonIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <path d="M12.8 10.2A5.2 5.2 0 0 1 5.8 3.2 5.5 5.5 0 1 0 12.8 10.2Z" />
    </svg>
  );
}

export function RefreshIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <path d="M13 4.5A5.5 5.5 0 0 0 3.4 5.5" />
      <path d="M3 2.5v3h3" />
      <path d="M3 11.5a5.5 5.5 0 0 0 9.6-1" />
      <path d="M13 13.5v-3h-3" />
    </svg>
  );
}

export function PlusIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

export function ChevronRightIcon({ className = "context-chevron" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} width={13} height={13} className={className}>
      <path d="M6 3.5L10 8l-4 4.5" />
    </svg>
  );
}

export function ChevronDownIcon({ className = "action-menu-chevron" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} width={13} height={13} className={className}>
      <path d="M3.5 6L8 10.5 12.5 6" />
    </svg>
  );
}

export function MoreHorizontalIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className} fill="currentColor" stroke="none">
      <circle cx="3.5" cy="8" r="1.3" />
      <circle cx="8" cy="8" r="1.3" />
      <circle cx="12.5" cy="8" r="1.3" />
    </svg>
  );
}

export function SlidersIcon({ className = "sidebar-icon" }: IconProps): ReactNode {
  return (
    <svg {...baseProps} className={className}>
      <path d="M2.5 4.5h11M2.5 11.5h11" />
      <circle cx="6" cy="4.5" r="1.6" fill="var(--card-bg)" />
      <circle cx="10.5" cy="11.5" r="1.6" fill="var(--card-bg)" />
    </svg>
  );
}
