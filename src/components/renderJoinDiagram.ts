import { flowchart } from "@mermaid-js/diagram-flowchart";
import mermaid, { type ExtensionPlugin, type LaidOut } from "@mermaid-js/mermaid-base";
import type { JoinSummary } from "@/lib/vault/joinSummary";
import { compactLoginName } from "@/lib/vault/vaultState";

// Reserve exactly the space occupied by the React cards and transfer labels.
// Only dimensions and generated IDs enter the preview's Mermaid source.
const previewCards: ExtensionPlugin = {
  kind: "extension",
  id: "join-cards",
  label: {
    box(raw) {
      const size = /^slot(\d+)x(\d+)$/.exec(raw);
      if (!size) return;
      const height = Number(size[2]);
      return { width: Number(size[1]), height, baseline: height / 2, node: { tag: "g" } };
    },
  },
  postLayout(out, { state }) {
    if (out.kind !== "graph" || out.diagram !== "flowchart") return out;
    // The originals belong on the left in a left-to-right graph. Reverse only
    // their routes so Mermaid puts the arrowhead at the archive or removal box.
    for (const [id, edge] of out.layout.edges) {
      if (!id.startsWith("move")) continue;
      edge.points.reverse();
      edge.ports = { source: edge.ports.target, target: edge.ports.source };
    }
    state.layout = out.layout;
    return out;
  },
  afterMount(host, _, state) {
    const graph = host.closest(".join-map");
    if (!graph) return;
    const layout = state.layout as Extract<LaidOut, { kind: "graph" }>["layout"];
    const diagram = host.querySelector("svg")!;
    diagram.style.width = layout.width + "px";
    diagram.style.height = layout.height + "px";
    diagram.style.maxWidth = "none";
    for (const card of graph.querySelectorAll<HTMLElement>("[data-node]")) {
      const id = card.dataset.node!;
      const { x, y } = layout.nodes.get(id)!;
      card.style.left = `calc(50% + ${x - layout.width / 2}px)`;
      card.style.top = `${y}px`;
      const label = layout.edges.get("copy_" + id)?.label;
      if (label) {
        const transfers = card.querySelector<HTMLElement>(".join-transfers")!;
        transfers.style.left = `calc(50% + ${label.x - x}px)`;
        transfers.style.top = `calc(50% + ${label.y - y}px)`;
      }
    }
  },
};

mermaid.initialize({ startOnLoad: false, securityLevel: "stricter", flowchart: { nodeSpacing: 16 } });
await mermaid.registerPlugins([flowchart, previewCards]);

function slot(element: HTMLElement) {
  return `slot${element.offsetWidth}x${element.offsetHeight}`;
}

export function joinPreviewSource(graph: HTMLElement, sources: JoinSummary["sources"]) {
  const kept = graph.querySelector<HTMLElement>(".join-kept")!;
  if (getComputedStyle(kept).position !== "absolute") return;
  let destination = graph.querySelector<HTMLElement>(".join-originals")?.dataset.node;
  const lines = ["flowchart LR"];
  for (const card of graph.querySelectorAll<HTMLElement>("[data-node]")) {
    lines.push(`${card.dataset.node}["${slot(card)}"]`);
  }
  // Reserve the left column before the first approval so the buttons stay under the pointer.
  if (!destination && graph.querySelector("button[aria-pressed]")) {
    destination = "reserve";
    lines.push(`reserve["slot${kept.offsetWidth}x1"]`);
  }
  sources.forEach(({ outcome, transfers }, index) => {
    const id = `s${index}`;
    // Invisible links preserve source order when only some originals move or contribute data.
    if (destination) lines.push(`${destination} ${outcome === "active" ? "~~~" : `move${index}@-.->`} ${id}`);
    if (transfers.length) {
      const list = graph.querySelector<HTMLElement>(`[data-node="${id}"] .join-transfers`)!;
      const label = getComputedStyle(list).position === "absolute" ? `|${slot(list)}|` : "";
      lines.push(`${id} copy_${id}@-->${label} kept`);
    } else lines.push(`${id} ~~~ kept`);
  });
  return lines.join("\n");
}

export function mountJoinPreview(host: HTMLElement, code: string, start: number) {
  return mermaid.mount(host, code, {
    id: `join-preview-${start}`,
    config: {
      suppressErrorRendering: true,
      themeVariables: { nodePaddingX: 0, nodePaddingY: 0 },
      flowchart: { minNodeWidth: 0, rankSpacing: 32, nodeSpacing: 18, diagramPadding: 4 },
    },
  });
}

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

function transferLink(transfers: JoinSummary["sources"][number]["transfers"]) {
  if (!transfers.length) return "~~~";
  // Keep short labels together without wrapping a passkey number onto another line.
  const rows: string[] = [];
  for (const { kind, label } of transfers) {
    const part = markers[kind] ? `${markers[kind]} ${label}` : label;
    const last = rows.at(-1);
    if (last && last.length + 3 + part.length <= 26) rows[rows.length - 1] += ` · ${part}`;
    else rows.push(part);
  }
  return `-->|${rows.join("<br/>")}|`;
}

export function renderJoinDiagram(host: HTMLElement, main: string, sources: JoinSummary["sources"], icons: Icons) {
  // Reserve label space with fixed text. Vault strings must never be parsed as Mermaid or markup.
  const placeholder = "W".repeat(14);
  const lines = ["flowchart LR", `kept("${placeholder}<br/>Kept login"):::kept`];
  const names = new Map([["kept", [main]]]);
  const destinations = {
    archived: { id: "archive", heading: "Archive", names: [] as string[] },
    removed: { id: "removal", heading: "Removed from export", names: [] as string[] },
  };
  const description = [`Kept ${main}.`];
  const statusLabels = {
    archived: "Archived",
    removed: "Removed",
    active: "Remained active",
  };
  for (const [index, { name, outcome, transfers, reused = [] }] of sources.entries()) {
    const id = `s${index}`;
    const status = statusLabels[outcome];
    const link = transferLink(transfers);
    if (outcome !== "active") {
      const destination = destinations[outcome];
      destination.names.push(name);
      lines.push(`${id} -.-> ${destination.id}`);
    }
    const details = [placeholder, status, ...reused];
    if (!transfers.length && !reused.length) details.push("Nothing copied");
    lines.push(`${id}("${details.join("<br/>")}"):::${outcome} ${link} kept`);
    names.set(id, [name]);
    const scope = outcome === "removed" ? " from export" : "";
    description.push(`${name}. ${status}${scope}. ${[...transfers.map(t => t.label), ...reused].join(", ") || "Nothing copied"}.`);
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
  applyLoginNames(diagram, names);
}

function applyLoginNames(diagram: Element, names: Map<string, string[]>) {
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
