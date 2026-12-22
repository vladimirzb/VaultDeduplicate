import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { useReveal } from "@/components/useReveal";

export default function RevealAllButton({ ids, reveal, paged }: {
  paged?: boolean;
  ids: string[];
  reveal: ReturnType<typeof useReveal>;
}) {
  if (!ids.length) return null;
  const allVisible = reveal.visible.size === ids.length;
  return (
    <Button type="button" size="sm" variant="outline"
      onClick={allVisible ? reveal.hide : () => reveal.showAll(ids)}>
      {allVisible ? <><EyeOff /> Hide all</> : <><Eye /> Reveal all</>}{paged && " on this page"}
    </Button>
  );
}
