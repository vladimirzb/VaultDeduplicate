import { useCallback, useEffect, useState } from "react";

export const revealSeconds = 15;

// Keep only the active field's identifier in state. A new reveal replaces the previous one.
export function useTimedReveal() {
  const [active, setActive] = useState<string | null>(null);
  const hide = useCallback(() => setActive(null), []);

  useEffect(() => {
    if (active === null) return;
    const timeout = window.setTimeout(hide, revealSeconds * 1000);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Mask the value first. A second Escape can dismiss the enclosing dialog.
      event.stopPropagation();
      event.preventDefault();
      hide();
    };
    window.addEventListener("blur", hide);
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("blur", hide);
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [active, hide]);

  function toggle(id: string) {
    setActive(current => current === id ? null : id);
  }

  return { active, toggle, hide };
}
