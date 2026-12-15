import { useCallback, useEffect, useState } from "react";

export function useReveal() {
  const [visible, setVisible] = useState<ReadonlySet<string>>(() => new Set());
  const hide = useCallback(() => setVisible(current => current.size ? new Set() : current), []);
  const active = visible.size > 0;

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Mask the values first. A second Escape can dismiss the enclosing dialog.
      event.stopPropagation();
      event.preventDefault();
      hide();
    };
    window.addEventListener("blur", hide);
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("blur", hide);
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [active, hide]);

  function toggle(id: string) {
    setVisible(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function showAll(ids: string[]) {
    setVisible(new Set(ids));
  }

  return { visible, active, toggle, showAll, hide };
}
