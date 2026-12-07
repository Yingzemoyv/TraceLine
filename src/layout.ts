import type { EventItem, Group, Project } from "./model";
import { MINUTE, PIXELS_PER_MINUTE, toTime, toX } from "./time";

export type Rect = { x: number; y: number; width: number; height: number };

export const MIN_CARD_WIDTH = 100;
export const minuteDelta = (pixels: number) =>
  Math.round(pixels / PIXELS_PER_MINUTE) * MINUTE;

export function resizeCardLayout(
  event: EventItem,
  rect: Rect,
  view: "timeline" | "flow",
) {
  if (view === "flow") {
    event.flow = { x: rect.x, y: rect.y };
    event.width = rect.width;
  } else {
    const dx = rect.x - toX(event.anchor?.cardLeftTime ?? event.time);
    // Keep the opposite edge fixed and the final width at or above the minimum.
    const farEdge = rect.width + dx;
    const maxMinutes = Math.floor(
      (farEdge - MIN_CARD_WIDTH) / PIXELS_PER_MINUTE,
    );
    const delta = dx === 0 ? 0 : Math.min(minuteDelta(dx), maxMinutes * MINUTE);
    event.width = farEdge - (delta / MINUTE) * PIXELS_PER_MINUTE;
    if (event.anchor) event.anchor.cardLeftTime += delta;
    else event.time += delta;
    event.y = rect.y;
  }
  event.height = rect.height;
}

// Freeze the size of candidates during a gesture, translating groups that are themselves dragged.
export function dropGroups(
  groups: Group[],
  moved: ReadonlySet<string>,
  dx: number,
  dy: number,
) {
  if (!groups.some((g) => moved.has(g.id))) return groups;
  const dt = minuteDelta(dx);
  return groups.map((g) =>
    moved.has(g.id)
      ? {
          ...g,
          start: g.start + dt,
          end: g.end === null ? null : g.end + dt,
          y: g.y + dy,
        }
      : g,
  );
}

export function cardRect(e: EventItem): Rect {
  const charsPerLine = Math.max(
    1,
    Math.floor((e.kind === "decision" ? e.width * 0.48 : e.width - 30) / 14),
  );
  return {
    x: toX(e.anchor?.cardLeftTime ?? e.time),
    y: e.y,
    width: e.width,
    height: Math.max(
      e.height,
      45 + Math.ceil([...e.title].length / charsPerLine) * 19,
    ),
  };
}

export function groupRect(g: Group): Rect {
  return {
    x: toX(g.start),
    y: g.y,
    width: Math.max(1, toX(g.end ?? g.start + 120 * MINUTE) - toX(g.start)),
    height: g.height,
  };
}

export function toggleAnchor(p: Project, id: string) {
  const event = p.events.find((e) => e.id === id);
  if (!event) return;
  if (event.anchor) {
    delete event.anchor;
    if (event.groupId) fitGroups(p, [event.groupId]);
  } else
    event.anchor = {
      cardLeftTime: event.time,
      y: event.y + cardRect(event).height / 2,
    };
}

// Pick by card center; retain its current group where overlapping, then choose
// the smallest containing group, with later groups winning ties.
export function groupAt(
  groups: Group[],
  rect: Rect,
  currentGroupId?: string | null,
): string | null {
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  const containing = groups.filter((g) => {
    const r = groupRect(g);
    return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
  });
  if (containing.some((g) => g.id === currentGroupId)) return currentGroupId!;
  let best: Group | undefined,
    area = Infinity;
  for (const g of containing) {
    const r = groupRect(g),
      next = r.width * r.height;
    if (next <= area) {
      best = g;
      area = next;
    }
  }
  return best?.id ?? null;
}

export function clampGroupRect(
  group: Group,
  members: EventItem[],
  proposed: Rect,
): Rect {
  const cards = members.filter((e) => e.groupId === group.id).map(cardRect);
  const left = Math.min(proposed.x, ...cards.map((r) => r.x));
  const top = Math.min(proposed.y, ...cards.map((r) => r.y));
  const right = Math.max(
    proposed.x + proposed.width,
    left + 1,
    ...cards.map((r) => r.x + r.width),
  );
  const bottom = Math.max(
    proposed.y + proposed.height,
    top + 1,
    ...cards.map((r) => r.y + r.height),
  );
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function setGroupRect(g: Group, r: Rect) {
  const old = groupRect(g);
  const right = r.x + r.width;
  const rightChanged = Math.abs(right - old.x - old.width) > 1e-7;
  if (r.x !== old.x || rightChanged) {
    const previousEnd = g.end ?? g.start + 120 * MINUTE;
    if (r.x !== old.x) g.start = Math.floor(toTime(r.x) / MINUTE) * MINUTE;
    g.end = rightChanged
      ? Math.ceil(toTime(right) / MINUTE) * MINUTE
      : previousEnd;
  }
  g.y = r.y;
  g.height = r.height;
}

export function resizeGroup(p: Project, id: string, rect: Rect) {
  const g = p.groups.find((group) => group.id === id);
  if (g) setGroupRect(g, clampGroupRect(g, p.events, rect));
}

// Expand only: existing deliberate space around members is preserved.
export function fitGroups(p: Project, ids?: string[]) {
  const selected = ids && new Set(ids);
  for (const g of p.groups) {
    if (selected && !selected.has(g.id)) continue;
    const old = groupRect(g),
      next = clampGroupRect(g, p.events, old);
    if (
      old.x !== next.x ||
      old.y !== next.y ||
      old.width !== next.width ||
      old.height !== next.height
    )
      setGroupRect(g, next);
  }
}

export function applyMove(
  p: Project,
  ids: string[],
  dx: number,
  dy: number,
  view: "timeline" | "flow",
  frozenGroups: Group[] = p.groups.map((g) => ({ ...g })),
) {
  const selected = new Set(ids),
    movedGroups = new Set(
      p.groups.filter((g) => selected.has(g.id)).map((g) => g.id),
    );
  const deltaTime = minuteDelta(dx);
  const candidates =
    view === "timeline" ? dropGroups(frozenGroups, movedGroups, dx, dy) : [];
  const affectedGroups = new Set(movedGroups);
  for (const e of p.events) {
    const withGroup =
      view === "timeline" && e.groupId !== null && movedGroups.has(e.groupId);
    if (!selected.has(e.id) && !withGroup) continue;
    if (view === "flow") {
      e.flow.x += dx;
      e.flow.y += dy;
      continue;
    }
    e.y += dy;
    if (e.anchor) {
      e.anchor.cardLeftTime += deltaTime;
      if (withGroup) {
        e.time += deltaTime;
        e.anchor.y += dy;
      }
    } else e.time += deltaTime;
    if (!withGroup) e.groupId = groupAt(candidates, cardRect(e), e.groupId);
    if (e.groupId) affectedGroups.add(e.groupId);
  }
  if (view === "timeline") {
    for (const g of p.groups)
      if (movedGroups.has(g.id)) {
        g.start += deltaTime;
        if (g.end !== null) g.end += deltaTime;
        g.y += dy;
      }
    fitGroups(p, [...affectedGroups]);
  }
}
