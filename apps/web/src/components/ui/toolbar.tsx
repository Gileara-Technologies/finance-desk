import type { ReactNode } from "react";

/**
 * A page's filters and actions on one bar. On a phone the filters sit two to a row, and an odd one
 * out spans the full row so no gap is left; the actions go on their own row beneath. On a desktop
 * the filters run in one line and the actions sit on the right.
 */
export function Toolbar({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mt-3 flex flex-col gap-2.5 rounded-lg border border-border bg-surface px-3 py-2.5 print:hidden md:flex-row md:flex-wrap md:items-end">
      <div className="cx-fields flex flex-wrap items-end gap-2.5">{children}</div>
      {actions && <div className="cx-actions flex flex-wrap items-center gap-2 md:ml-auto md:justify-end">{actions}</div>}
    </div>
  );
}
