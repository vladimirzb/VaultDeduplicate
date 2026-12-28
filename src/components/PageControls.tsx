import { Button } from "@/components/ui/button";

export function pageRange(page: number, count: number) {
  const size = 200;
  const pages = Math.ceil(count / size);
  const currentPage = Math.min(page, Math.max(1, pages));
  const start = (currentPage - 1) * size;
  return { pages, currentPage, start, end: start + size };
}

export function PageControls({ label, page, pages, onChange }: {
  label: string; page: number; pages: number; onChange: (page: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <nav aria-label={label} className="flex items-center gap-3 text-sm">
      <Button variant="outline" size="sm" disabled={page === 1} focusableWhenDisabled
        className="aria-disabled:opacity-50" onClick={() => onChange(page - 1)}>Previous</Button>
      <span role="status" className="text-muted-foreground tabular-nums">Page {page} of {pages}</span>
      <Button variant="outline" size="sm" disabled={page === pages} focusableWhenDisabled
        className="aria-disabled:opacity-50" onClick={() => onChange(page + 1)}>Next</Button>
    </nav>
  );
}
