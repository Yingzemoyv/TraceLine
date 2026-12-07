import type { Project } from "./model";
import { cardRect, groupRect, type Rect } from "./layout";
import { deriveRoutes } from "./routing";
import { NOTE_WIDTH, NOTE_HEIGHT, noteTether } from "./notes";
import { toX } from "./time";

type View = "timeline" | "flow" | "list";
const esc = (s: unknown) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const cleanColor = (s: string, fallback: string) =>
  /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d.,%\s]+\)|hsla?\([\d.,%\s]+\))$/i.test(s)
    ? s
    : fallback;
const chunks = (s: string, n: number) => {
  const chars = Array.from(s);
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += n)
    out.push(chars.slice(i, i + n).join(""));
  return out.length ? out : [""];
};
const date = (n: number, zone: string) => {
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(n);
  } catch {
    return new Date(n).toLocaleString();
  }
};
function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function projectMarkdown(p: Project): string {
  const lines = [
    `# ${p.name}`,
    "",
    p.description,
    "",
    `时区：${p.zone}`,
    "",
    "## 分组",
    "",
  ];
  for (const g of p.groups)
    lines.push(
      `- **${g.title}**　${date(g.start, p.zone)}${g.end === null ? "" : " 至 " + date(g.end, p.zone)}`,
    );
  lines.push("", "## 事件", "");
  for (const e of [...p.events].sort((a, b) => a.time - b.time))
    lines.push(
      `### ${e.title}`,
      "",
      `- 时间：${date(e.time, p.zone)}`,
      `- 类型：${e.kind === "decision" ? "决策" : "事件"}${e.milestone ? " · 里程碑" : ""}`,
      `- 分组：${p.groups.find((g) => g.id === e.groupId)?.title || "未分组"}`,
      `- 标签：${e.tags.join("、") || "无"}`,
      "",
      e.description,
      "",
      e.note,
      "",
      ...e.attachments.map(
        (a) => `- 附件：${a.name} (${a.size} bytes, SHA-256 ${a.sha256})`,
      ),
      "",
    );
  lines.push("## 关系", "");
  for (const l of p.edges)
    lines.push(
      `- ${p.events.find((e) => e.id === l.source)?.title || l.source} → ${p.events.find((e) => e.id === l.target)?.title || l.target}${l.label ? `：${l.label}` : ""}`,
    );
  return lines.join("\n");
}
type Box = { x: number; y: number; w: number; h: number };
const inlineNote = (s: string) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<tspan font-weight="bold">$1</tspan>')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

// Camera zoom determines whether a note is far enough away to show its tether.
function cameraZoom(p: Project, view: View) {
  if (view === "list") return 1;
  try {
    const zoom = JSON.parse(
      localStorage.getItem(`traceline-camera:${p.id}:${view}`) || "null",
    )?.zoom;
    return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  } catch {
    return 1;
  }
}

export function projectSvg(
  p: Project,
  view: View,
  zoom = cameraZoom(p, view),
): string {
  const events = [...p.events].sort((a, b) => a.time - b.time);
  const groupLines = p.groups.flatMap((g) =>
    chunks(
      `${g.title} · ${date(g.start, p.zone)}${g.end === null ? "" : " 至 " + date(g.end, p.zone)}`,
      70,
    ),
  );
  const heading = [
    ...chunks(p.name, 38).map((text) => ({ text, size: 26 })),
    ...chunks(p.description, 65).map((text) => ({ text, size: 15 })),
    {
      text: `${view === "timeline" ? "时间轴" : view === "flow" ? "流程图" : "事件列表"} · ${p.zone}`,
      size: 13,
    },
    ...groupLines.map((text) => ({ text, size: 14 })),
  ];
  const top =
    35 +
    heading.reduce((sum, line) => sum + (line.size === 26 ? 34 : 23), 0) +
    40;
  const cards = new Map<string, Box & { kind: string }>();
  const rects = new Map<string, Rect>();
  let listY = 0;
  for (const e of events) {
    const rect = cardRect(e);
    const x = view === "list" ? 0 : view === "flow" ? e.flow.x : rect.x;
    const y = view === "list" ? listY : view === "flow" ? e.flow.y : rect.y;
    const card = { x, y, w: rect.width, h: rect.height, kind: e.kind };
    cards.set(e.id, card);
    rects.set(e.id, { x, y, width: card.w, height: card.h });
    if (view === "list") listY += card.h + 20;
  }
  const groups =
    view === "timeline"
      ? p.groups.map((g) => {
          const r = groupRect(g);
          return { g, x: r.x, y: r.y, w: r.width, h: r.height };
        })
      : [];
  const routes = view === "list" ? null : deriveRoutes(p, view, rects);
  const notes =
    view === "list"
      ? []
      : events.flatMap((e) => {
          const layout = e.notesLayout?.[view];
          if (!layout?.open) return [];
          const body = (e.note || "暂无备注")
            .split(/\r?\n/)
            .flatMap((line) => chunks(line, 27));
          const attachments = e.attachments.flatMap((a) =>
            chunks(`附件：${a.name}`, 27),
          );
          const h = Math.max(
            NOTE_HEIGHT,
            55 + 18 * (body.length + attachments.length),
          );
          return [
            {
              e,
              box: { x: layout.x, y: layout.y, w: NOTE_WIDTH, h },
              body,
              attachments,
            },
          ];
        });
  // Include routed points, titles and notes in the export bounds.
  const boxes: Box[] = [
    ...cards.values(),
    ...groups,
    ...notes.map((n) => n.box),
  ];
  for (const e of events) {
    const c = cards.get(e.id)!;
    const titleWidth = Math.max(
      1,
      Math.floor((c.w - (e.kind === "decision" ? c.w / 2 : 24)) / 16),
    );
    const lines = chunks(e.title, titleWidth).length;
    boxes.push({ ...c, h: Math.max(c.h, 85 + lines * 22) });
  }
  if (routes)
    for (const edge of p.edges) {
      const route = routes.edges.get(edge.id);
      if (!route) continue;
      // Smooth curves use control points up to 60 units beyond their endpoints.
      const margin = edge.style === "smooth" ? 60 : 0;
      for (const point of route.points)
        boxes.push({
          x: point.x - margin,
          y: point.y - margin,
          w: 2 * margin,
          h: 2 * margin,
        });
    }
  const axisTimes =
    view === "timeline"
      ? [
          ...events.flatMap((e) => [e.time, e.anchor?.cardLeftTime ?? e.time]),
          ...p.groups.flatMap((g) => [g.start, g.end ?? g.start + 7200000]),
        ]
      : [];
  const axisX = axisTimes.map(toX);
  const minX = boxes.length ? Math.min(...boxes.map((b) => b.x), ...axisX) : 0;
  const minY = boxes.length ? Math.min(...boxes.map((b) => b.y)) : 0;
  const maxX = boxes.length
    ? Math.max(...boxes.map((b) => b.x + b.w), ...axisX)
    : 100;
  const maxY = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) : 100;
  const offsetX = 40 - minX,
    offsetY = top - minY;
  const width = Math.max(1100, maxX - minX + 80),
    height = Math.max(top + 100, maxY - minY + top + 50);
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="10" refY="5" orient="auto"><path d="M0 0L10 5L0 10Z" fill="context-stroke"/></marker></defs><rect width="100%" height="100%" fill="#fff"/><g font-family="Arial, 'Microsoft YaHei', sans-serif">`,
  ];
  let headingY = 35;
  for (const line of heading) {
    out.push(
      `<text x="40" y="${headingY}" font-size="${line.size}" fill="#334155"${line.size === 26 ? ' font-weight="bold"' : ""}>${esc(line.text)}</text>`,
    );
    headingY += line.size === 26 ? 34 : 23;
  }
  if (axisTimes.length) {
    const first = Math.min(...axisTimes),
      last = Math.max(...axisTimes);
    const x1 = toX(first) + offsetX,
      x2 = toX(last) + offsetX;
    const axisY = top - 22;
    out.push(
      `<path d="M${x1} ${axisY} H${x2}" stroke="#94a3b8"/><text x="${x1}" y="${axisY - 5}" font-size="12" fill="#475569">${esc(date(first, p.zone))}</text>`,
    );
    if (x2 - x1 > 220)
      out.push(
        `<text x="${x2}" y="${axisY - 5}" text-anchor="end" font-size="12" fill="#475569">${esc(date(last, p.zone))}</text>`,
      );
  }
  out.push(`<g transform="translate(${offsetX} ${offsetY})">`);
  for (const b of groups)
    out.push(
      `<rect data-group-id="${esc(b.g.id)}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="8" fill="${cleanColor(b.g.fill, "#eef1ff")}" fill-opacity="0.55" stroke="#aab5cc"/>`,
    );
  if (routes)
    for (const l of p.edges) {
      const route = routes.edges.get(l.id);
      if (!route) continue;
      out.push(
        `<path data-edge-id="${esc(l.id)}" d="${esc(route.path)}" fill="none" stroke="${cleanColor(l.color, "#64748b")}" stroke-width="2" marker-end="url(#arrow)"/><text x="${route.label.x}" y="${route.label.y - 5}" font-size="13">${esc(l.label)}</text>`,
      );
    }
  for (const e of events) {
    const c = cards.get(e.id)!,
      decision = e.kind === "decision";
    const titleWidth = Math.max(
      1,
      Math.floor((c.w - (decision ? c.w / 2 : 24)) / 16),
    );
    const lines = chunks(e.title, titleWidth);
    const groupText = chunks(
      p.groups.find((g) => g.id === e.groupId)?.title || "",
      Math.max(1, Math.floor((c.w - (decision ? c.w / 2 : 24)) / 12)),
    );
    const center = c.x + c.w / 2;
    const shape = decision
      ? `<polygon points="${center},${c.y} ${c.x + c.w},${c.y + c.h / 2} ${center},${c.y + c.h} ${c.x},${c.y + c.h / 2}"`
      : `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="0"`;
    const textX = decision ? center : c.x + 12,
      textY = decision
        ? c.y +
          c.h / 2 -
          (lines.length * 22 + groupText.length * 16 + 22) / 2 +
          18
        : c.y + 24,
      anchor = decision ? ' text-anchor="middle"' : "";
    out.push(
      `${shape} data-event-id="${esc(e.id)}" fill="${cleanColor(e.fill, "#fff")}" stroke="${cleanColor(e.border, "#94a3b8")}"/><text x="${textX}" y="${textY}" font-size="16" font-weight="bold" fill="${cleanColor(e.ink, "#111827")}"${anchor}>`,
    );
    lines.forEach((line, i) =>
      out.push(`<tspan x="${textX}" dy="${i ? 22 : 0}">${esc(line)}</tspan>`),
    );
    const timeY = textY + lines.length * 22 + 4;
    out.push(
      `</text><text x="${textX}" y="${timeY}" font-size="12" fill="#475569"${anchor}>${esc(date(e.time, p.zone))}</text>`,
    );
    if (e.milestone) {
      const fx = decision ? center - 8 : c.x + c.w - 19;
      out.push(
        `<path data-milestone-id="${esc(e.id)}" d="M${fx} ${timeY - 13}v14 M${fx} ${timeY - 13}h10l-2 4 2 3h-10Z" fill="#d72f37" stroke="#d72f37"/>`,
      );
    }
    out.push(
      `<text x="${textX}" y="${timeY + 18}" font-size="12" fill="#64748b"${anchor}>`,
    );
    groupText.forEach((line, i) =>
      out.push(`<tspan x="${textX}" dy="${i ? 16 : 0}">${esc(line)}</tspan>`),
    );
    out.push("</text>");
  }
  for (const { e, box, body, attachments } of notes) {
    const card = cards.get(e.id)!;
    // Match the canvas tether threshold and endpoint using its fixed on-screen note rectangle.
    const tether = noteTether(card, { ...box, h: NOTE_HEIGHT }, zoom);
    if (tether)
      out.push(
        `<line data-note-tether="${esc(e.id)}" x1="${tether.x1}" y1="${tether.y1}" x2="${tether.x2}" y2="${tether.y2}" stroke="#a88639" stroke-dasharray="5 5"/>`,
      );
    out.push(
      `<g data-note-id="${esc(e.id)}"><rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="#fff7cb" stroke="#d8bd68"/><rect x="${box.x}" y="${box.y}" width="${box.w}" height="30" fill="#f3df96"/><text x="${box.x + 10}" y="${box.y + 20}" font-size="13" font-weight="bold">${esc(e.title)}</text>`,
    );
    [...body, ...attachments].forEach((line, i) =>
      out.push(
        `<text x="${box.x + 10}" y="${box.y + 50 + i * 18}" font-size="13" fill="#4d4123">${inlineNote(line)}</text>`,
      ),
    );
    out.push("</g>");
  }
  out.push("</g></g></svg>");
  return out.join("");
}
async function raster(svg: string): Promise<HTMLCanvasElement> {
  const image = new Image(),
    url = URL.createObjectURL(
      new Blob([svg], { type: "image/svg+xml;charset=utf-8" }),
    );
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("导出图像渲染失败"));
      image.src = url;
    });
    const canvas = document.createElement("canvas"),
      factor = Math.min(
        2,
        16000 / image.width,
        16000 / image.height,
        Math.sqrt(60000000 / (image.width * image.height)),
      );
    canvas.width = Math.ceil(image.width * factor);
    canvas.height = Math.ceil(image.height * factor);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建导出画布");
    ctx.scale(factor, factor);
    ctx.drawImage(image, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function exportProject(
  p: Project,
  format: "svg" | "png" | "pdf" | "md",
  view: View,
): Promise<void> {
  const name = (p.name || "TraceLine").replace(/[\\/:*?"<>|]/g, "_");
  if (format === "md") {
    save(
      new Blob([projectMarkdown(p)], { type: "text/markdown;charset=utf-8" }),
      `${name}.md`,
    );
    return;
  }
  const svg = projectSvg(p, view);
  if (format === "svg") {
    save(
      new Blob([svg], { type: "image/svg+xml;charset=utf-8" }),
      `${name}.svg`,
    );
    return;
  }
  const canvas = await raster(svg);
  if (format === "png") {
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("PNG 生成失败"))),
        "image/png",
      ),
    );
    save(blob, `${name}.png`);
    return;
  }
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({
      orientation: canvas.width > canvas.height ? "landscape" : "portrait",
      unit: "pt",
      format: "a4",
    }),
    width = pdf.internal.pageSize.getWidth() - 40,
    height = pdf.internal.pageSize.getHeight() - 40,
    scale = width / canvas.width,
    sliceHeight = Math.max(1, Math.floor(height / scale));
  for (let y = 0; y < canvas.height; y += sliceHeight) {
    if (y) pdf.addPage();
    const part = document.createElement("canvas");
    part.width = canvas.width;
    part.height = Math.min(sliceHeight, canvas.height - y);
    const context = part.getContext("2d");
    if (!context) throw new Error("无法创建 PDF 页面");
    context.drawImage(
      canvas,
      0,
      y,
      canvas.width,
      part.height,
      0,
      0,
      canvas.width,
      part.height,
    );
    pdf.addImage(
      part.toDataURL("image/png"),
      "PNG",
      20,
      20,
      width,
      part.height * scale,
    );
  }
  pdf.save(`${name}.pdf`);
}
