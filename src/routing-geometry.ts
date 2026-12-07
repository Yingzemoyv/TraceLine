import type { Rect } from "./layout";
import type { Point } from "./model";
import { portPoint } from "./ports";

export type Axis = "x" | "y";
export type PortPoint = ReturnType<typeof portPoint>;
export type Terminal = {
  port: PortPoint;
  lead: Point;
  axis: Axis;
  direction: number;
  boundary: number;
};

export const clearance = 12;
const leadLength = 18;
const bendCost = 24;

export const otherAxis = (axis: Axis): Axis => (axis === "x" ? "y" : "x");
export const delta = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
export const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
export const along = (a: Point, b: Point): Axis => (a.y === b.y ? "x" : "y");

export function terminal(box: Rect, kind: string, handle: string): Terminal {
  const { x, y, width, height } = box;
  const port = portPoint({ x, y, w: width, h: height }, kind, handle);
  // At a corner the horizontal ray is outward for the card and for the diamond.
  const axis = port.dx ? "x" : "y";
  const direction = Math.sign(axis === "x" ? port.dx : port.dy);
  const boundary =
    box[axis] + (direction > 0 ? (axis === "x" ? width : height) : 0);
  return {
    port,
    axis,
    direction,
    boundary,
    lead: { x: port.x, y: port.y, [axis]: boundary + direction * leadLength },
  };
}

function inside(p: Point, r: Rect) {
  return p.x > r.x && p.x < r.x + r.width && p.y > r.y && p.y < r.y + r.height;
}

export function crosses(a: Point, b: Point, r: Rect) {
  if (a.x === b.x)
    return (
      a.x > r.x &&
      a.x < r.x + r.width &&
      Math.max(a.y, b.y) > r.y &&
      Math.min(a.y, b.y) < r.y + r.height
    );
  return (
    a.y > r.y &&
    a.y < r.y + r.height &&
    Math.max(a.x, b.x) > r.x &&
    Math.min(a.x, b.x) < r.x + r.width
  );
}

export function routeClear(points: Point[], boxes: Rect[]) {
  return points.every(
    (b, i) => i === 0 || !boxes.some((box) => crosses(points[i - 1], b, box)),
  );
}

export function expanded(r: Rect, padding = clearance): Rect {
  return {
    x: r.x - padding,
    y: r.y - padding,
    width: r.width + padding * 2,
    height: r.height + padding * 2,
  };
}

export function collapse(points: Point[]) {
  const result: Point[] = [];
  for (const point of points) {
    const b = result.at(-1),
      a = result.at(-2);
    if (b && samePoint(b, point)) continue;
    if (
      a &&
      b &&
      along(a, b) === along(b, point) &&
      delta(a, point) === delta(a, b) + delta(b, point)
    )
      result.pop();
    result.push(point);
  }
  return result;
}

type RouteEnds = {
  from: Terminal;
  to: Terminal;
  fromJoint?: Point;
  toJoint?: Point;
};

function corners(a: Point, b: Point, axis: Axis, value: number): Point[] {
  return [a, { ...a, [axis]: value }, { ...b, [axis]: value }, b];
}

function templates(a: Point, b: Point) {
  const result = [
    corners(a, b, "x", (a.x + b.x) / 2),
    corners(a, b, "y", (a.y + b.y) / 2),
  ];
  for (const axis of ["x", "y"] as const)
    for (const value of [a[axis], b[axis]])
      result.push(corners(a, b, axis, value));
  return result;
}

function routeScore(points: Point[], ends: RouteEnds) {
  const path = collapse([ends.from.port, ...points, ends.to.port]);
  let score = 0;
  for (let i = 1; i < path.length; i += 1)
    score += delta(path[i - 1], path[i]) + (i > 1 ? bendCost : 0);
  if (points.length > 1) {
    if (ends.fromJoint && along(points[0], points[1]) === ends.from.axis)
      score += bendCost * 3;
    if (ends.toJoint && along(points.at(-2)!, points.at(-1)!) === ends.to.axis)
      score += bendCost * 3;
  }
  return score;
}

type QueueItem = { state: number; rank: number };

class RouteQueue {
  private items: QueueItem[] = [];

  push(item: QueueItem) {
    const items = this.items;
    let at = items.length;
    items.push(item);
    while (at > 0) {
      const parent = Math.floor((at - 1) / 2);
      if (items[parent].rank <= item.rank) break;
      items[at] = items[parent];
      at = parent;
    }
    items[at] = item;
  }

  pop() {
    const items = this.items;
    const result = items[0],
      last = items.pop();
    if (!last || !items.length) return result;
    let at = 0;
    while (at * 2 + 1 < items.length) {
      let child = at * 2 + 1;
      if (items[child + 1]?.rank < items[child].rank) child += 1;
      if (last.rank <= items[child].rank) break;
      items[at] = items[child];
      at = child;
    }
    items[at] = last;
    return result;
  }
}

// Orthogonal visibility grid. Arrival direction is part of the state so that
// crossing a grid intersection does not discard a route with fewer later turns.
function gridRoute(
  a: Point,
  b: Point,
  boxes: Rect[],
  ends: RouteEnds,
): Point[] | undefined {
  const xs = [
    ...new Set([a.x, b.x, ...boxes.flatMap((r) => [r.x, r.x + r.width])]),
  ].sort((x, y) => x - y);
  const ys = [
    ...new Set([a.y, b.y, ...boxes.flatMap((r) => [r.y, r.y + r.height])]),
  ].sort((x, y) => x - y);
  const start = xs.indexOf(a.x) * ys.length + ys.indexOf(a.y);
  const end = xs.indexOf(b.x) * ys.length + ys.indexOf(b.y);
  if (boxes.some((box) => inside(a, box) || inside(b, box))) return;
  const queue = new RouteQueue();
  const dist = new Map<number, number>();
  const previous = new Map<number, number>();
  const axisIndex = (axis: Axis) => (axis === "x" ? 0 : 1);
  const initial = start * 2 + axisIndex(ends.from.axis);
  dist.set(initial, 0);
  queue.push({ state: initial, rank: delta(a, b) });
  let goal = -1,
    goalCost = Infinity;
  for (let current = queue.pop(); current; current = queue.pop()) {
    const { state, rank } = current;
    if (rank >= goalCost) break;
    const at = Math.floor(state / 2);
    const xi = Math.floor(at / ys.length),
      yi = at % ys.length;
    const p = { x: xs[xi], y: ys[yi] };
    const cost = dist.get(state)!;
    if (rank > cost + delta(p, b)) continue;
    if (at === end) {
      const matchesAxis = state % 2 === axisIndex(ends.to.axis);
      const finish =
        cost + (matchesAxis ? (ends.toJoint ? bendCost * 3 : 0) : bendCost);
      if (finish < goalCost) {
        goal = state;
        goalCost = finish;
      }
      continue;
    }
    for (const [x, y, axis] of [
      [xi - 1, yi, 0],
      [xi + 1, yi, 0],
      [xi, yi - 1, 1],
      [xi, yi + 1, 1],
    ]) {
      if (x < 0 || y < 0 || x >= xs.length || y >= ys.length) continue;
      const q = { x: xs[x], y: ys[y] };
      if (boxes.some((box) => inside(q, box) || crosses(p, q, box))) continue;
      const next = (x * ys.length + y) * 2 + axis;
      const turn = state % 2 === axis ? 0 : bendCost;
      const departure =
        at === start && ends.fromJoint && !turn ? bendCost * 3 : 0;
      const nextCost = cost + delta(p, q) + turn + departure;
      if (nextCost >= (dist.get(next) ?? Infinity)) continue;
      dist.set(next, nextCost);
      previous.set(next, state);
      queue.push({ state: next, rank: nextCost + delta(q, b) });
    }
  }
  if (goal < 0) return;
  const points: Point[] = [];
  for (
    let state: number | undefined = goal;
    state !== undefined;
    state = previous.get(state)
  ) {
    const at = Math.floor(state / 2);
    points.push({ x: xs[Math.floor(at / ys.length)], y: ys[at % ys.length] });
  }
  return collapse(points.reverse());
}

function preferredRoute(ends: RouteEnds, boxes: Rect[]): Point[] | undefined {
  const { from, to, fromJoint, toJoint } = ends;
  const a = fromJoint ?? from.lead,
    b = toJoint ?? to.lead;
  if (!routeClear([from.lead, a], boxes) || !routeClear([b, to.lead], boxes))
    return;
  let result: Point[] | undefined,
    score = Infinity;
  const candidates = templates(a, b).map(collapse);
  for (const points of candidates) {
    if (!routeClear(points, boxes)) continue;
    const next = routeScore(points, ends);
    if (next < score) {
      score = next;
      result = points;
    }
  }
  if (!result) {
    // Most projects only need the obstacles on the direct corridor. Expand
    // the visibility grid if its initial detour encounters another card.
    const active = new Set(
      boxes.filter((box) =>
        candidates.some((path) => !routeClear(path, [box])),
      ),
    );
    while (active.size) {
      const path = gridRoute(a, b, [...active], ends);
      if (!path) break;
      const blockers = boxes.filter(
        (box) => !active.has(box) && !routeClear(path, [box]),
      );
      if (!blockers.length) {
        result = path;
        break;
      }
      blockers.forEach((box) => active.add(box));
    }
  }
  return result && collapse([from.lead, ...result, to.lead]);
}

function selectRoute(ends: RouteEnds, boxes: Rect[]) {
  const { from, to, fromJoint, toJoint } = ends;
  if (fromJoint || toJoint) {
    const shared = preferredRoute(ends, boxes);
    if (shared) return shared;
    if (fromJoint && toJoint) {
      const one =
        preferredRoute({ from, to, fromJoint }, boxes) ??
        preferredRoute({ from, to, toJoint }, boxes);
      if (one) return one;
    }
  }
  return preferredRoute({ from, to }, boxes);
}

export function fitsTerminal(end: Terminal, point: Point) {
  return (
    point[otherAxis(end.axis)] === end.port[otherAxis(end.axis)] &&
    (point[end.axis] - end.boundary) * end.direction >= 0
  );
}

function fitLead(end: Terminal, length: number, boxes: Rect[]): Terminal {
  const { axis, port, direction, boundary } = end;
  const across = otherAxis(axis);
  for (const box of boxes) {
    const size = axis === "x" ? box.width : box.height;
    const width = across === "x" ? box.width : box.height;
    if (port[across] <= box[across] || port[across] >= box[across] + width)
      continue;
    const face = box[axis] + (direction > 0 ? 0 : size);
    const ahead = (face - boundary) * direction;
    if (ahead + size > 0) length = Math.min(length, Math.max(ahead, 0));
  }
  return {
    ...end,
    lead: { ...end.lead, [axis]: boundary + length * direction },
  };
}

export function orthogonalRoute(
  ends: RouteEnds,
  obstacles: Rect[],
  endpointBoxes: Rect[],
) {
  const { from, to } = ends;
  const opposed = from.axis === to.axis && from.direction !== to.direction;
  const gap = opposed
    ? (to.boundary - from.boundary) * from.direction
    : Infinity;
  const length = gap > 0 && gap < leadLength * 2 ? gap / 3 : leadLength;
  // In a crowded port corridor the route can still turn with less clearance.
  for (const boxes of [obstacles.map((box) => expanded(box)), obstacles]) {
    const a = fitLead(from, length, [endpointBoxes[1], ...boxes]);
    const b = fitLead(to, length, [endpointBoxes[0], ...boxes]);
    if (
      !routeClear([a.port, a.lead], boxes) ||
      !routeClear([b.port, b.lead], boxes)
    )
      continue;
    const points = selectRoute({ ...ends, from: a, to: b }, [
      ...endpointBoxes,
      ...boxes,
    ]);
    if (points) return points;
  }
  return collapse(
    corners(
      from.lead,
      to.lead,
      from.axis,
      (from.lead[from.axis] + to.lead[from.axis]) / 2,
    ),
  );
}
