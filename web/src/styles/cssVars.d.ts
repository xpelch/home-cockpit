import "react";

declare module "react" {
  interface CSSProperties {
    "--sidebar-width"?: string;
    "--master-width"?: string;
    "--diff-sidebar-width"?: string;
  }
}
