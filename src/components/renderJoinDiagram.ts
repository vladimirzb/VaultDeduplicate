import { flowchart } from "@mermaid-js/diagram-flowchart";
import mermaid from "@mermaid-js/mermaid-base";
import type { JoinSummary } from "@/lib/vault/joinSummary";
import { compactLoginName } from "@/lib/vault/vaultState";

mermaid.initialize({ startOnLoad: false, securityLevel: "stricter", flowchart: { nodeSpacing: 16 } });
await mermaid.registerPlugins([flowchart]);

type Icons = Record<"totp" | "passkey" | "fields", SVGSVGElement>;

// Mermaid lays out the text first. Replace each marker with an em of space
// and place the existing Lucide SVG there, outside Mermaid's parser.
const markers = { totp: "◆", passkey: "●", fields: "☰", url: "", notes: "" };
const markerPattern = /[◆●☰]/g;

function addTransferIcons(diagram: Element, icons: Icons) {
  const byMarker: Record<string, SVGSVGElement> = {
    [markers.totp]: icons.totp, [markers.passkey]: icons.passkey, [markers.fields]: icons.fields,
  };
  // Single-line edge labels have a text node, multiline labels have one tspan per row.
  for (const row of diagram.querySelectorAll<SVGTextContentElement>(".edgeLabel text:not(:has(tspan)), .edgeLabel tspan")) {
    const text = row.textContent ?? "";
    const slots = [...text.matchAll(markerPattern)];
    if (!slots.length) continue;
    row.textContent = text.replace(markerPattern, "\u2003");
    for (const slot of slots) {
      const { x, y } = row.getStartPositionOfChar(slot.index);
      const icon = byMarker[slot[0]].cloneNode(true) as SVGSVGElement;
      icon.setAttribute("x", String(x));
      icon.setAttribute("y", String(y - 12));
      row.closest(".edgeLabel")!.append(icon);
    }
  }
}

export function renderJoinDiagram(host: HTMLElement, main: string, sources: JoinSummary["sources"], applied: boolean, icons: Icons) {
  // Reserve label space with fixed text. Vault strings must never be parsed as Mermaid or markup.
  const placeholder = "W".repeat(14);
  const lines = ["flowchart LR", `kept("${placeholder}<br/>Kept login"):::kept`];
  const names = new Map([["kept", [main]]]);
  const destinations = {
    archived: { id: "archive", heading: "Archive", names: [] as string[] },
    removed: { id: "removal", heading: applied ? "Removed from export" : "Remove from export", names: [] as string[] },
  };
  const description = [`${applied ? "Kept" : "Keeping"} ${main}.`];
  const statusLabels = {
    archived: applied ? "Archived" : "Will be archived",
    removed: applied ? "Removed" : "Will be removed",
    active: applied ? "Remained active" : "Stays active",
  };
  for (const [index, { name, outcome, transfers }] of sources.entries()) {
    const id = `s${index}`;
    const status = statusLabels[outcome];
    // Keep short labels together without wrapping a passkey number onto another line.
    const rows: string[] = [];
    for (const { kind, label } of transfers) {
      const part = markers[kind] ? `${markers[kind]} ${label}` : label;
      const last = rows.at(-1);
      if (last && last.length + 3 + part.length <= 26) rows[rows.length - 1] += ` · ${part}`;
      else rows.push(part);
    }
    const link = transfers.length ? `-->|${rows.join("<br/>")}|` : "-.-|Nothing copied|";
    if (outcome !== "active") {
      const destination = destinations[outcome];
      destination.names.push(name);
      lines.push(`${id} -.-> ${destination.id}`);
    }
    lines.push(`${id}("${placeholder}<br/>${status}"):::${outcome} ${link} kept`);
    names.set(id, [name]);
    const scope = outcome === "removed" ? " from export" : "";
    description.push(`${name}. ${status}${scope}. ${transfers.map(t => t.label).join(", ") || "Nothing copied"}.`);
  }
  for (const { id, heading, names: logins } of Object.values(destinations)) {
    if (!logins.length) continue;
    const rows = [heading, ...logins];
    lines.push(`${id}("${rows.map(() => placeholder).join("<br/>")}"):::${id}`);
    names.set(id, rows);
  }

  const { svg } = mermaid.renderSync(lines.join("\n"));
  const diagram = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  if (diagram.localName !== "svg") throw new Error("Invalid join diagram");
  diagram.setAttribute("aria-label", description.join(" "));
  host.replaceChildren(diagram);
  addTransferIcons(diagram, icons);
  for (const [id, labels] of names) {
    const node = diagram.querySelector(`.node[data-id="${id}"]`);
    const spans = node?.querySelectorAll("tspan");
    if (!node || !spans || spans.length < labels.length) throw new Error("Missing diagram label");
    const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
    title.textContent = labels.join("\n");
    node.prepend(title);
    labels.forEach((name, i) => {
      const label = spans[i];
      label.textContent = compactLoginName(name);
      if (label.getComputedTextLength() > 190) {
        label.setAttribute("lengthAdjust", "spacingAndGlyphs");
        label.setAttribute("textLength", "190");
      }
    });
  }
}
