import type { ReactNode } from "react";

interface Props {
  title?: string;
  children: ReactNode;
}

/**
 * Small plain-English explainer. Sits next to a complex UI element and
 * tells the reader in 2-4 short bullets what they are looking at.
 */
export function ExplainBox({ title = "What this is", children }: Props) {
  return (
    <aside className="explain-box" aria-label={title}>
      <div className="explain-box__title">{title}</div>
      <div className="explain-box__body">{children}</div>
    </aside>
  );
}
