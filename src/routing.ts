import { cardRect, type Rect } from "./layout";
import type { Link, Point, Project } from "./model";
import {
  along,
  delta,
  fitsTerminal,
  orthogonalRoute,
  otherAxis,
  routeClear,
  samePoint,
  terminal,
  type Axis,
  type PortPoint,
  type Terminal,
} from "./routing-geometry";

type RouteView = "timeline" | "flow";
type Waypoint = Point & { xTrunk?: string; yTrunk?: string };
type SavedRoute = {
  binding: string;
  points: Waypoint[];
} & (
  | { mode: "auto"; bundles: string; start: Point; end: Point }
  | { mode: "manual" }
);
export type ViewRouting = {
  edges: Record<string, SavedRoute>;
  trunks: Record<string, number>;
};
export type ProjectRouting = Partial<Record<RouteView, ViewRouting>>;

type Participant = {
  edgeId: string;
  binding: string;
  points: Waypoint[];
  index: number;
  span?: { a: Point; b: Point };
};
export type RouteSegment = {
  id: string;
  a: Point;
  b: Point;
  axis: Axis;
  members: Participant[];
};
export type RouteGeometry = {
  path: string;
  label: Point;
  points: Point[];
  segments: RouteSegment[];
};
export type RouteDragPreview = { segment: RouteSegment; delta: number };
export type DerivedRoutes = {
  edges: Map<string, RouteGeometry>;
  routing: ViewRouting;
};

type RoutedPath = { binding: string; points: Waypoint[] };
type LinkEnd = {
  terminal: Terminal;
  rect: Rect;
  bundle: string;
  joint?: Point;
};
type BundleMember = {
  end: LinkEnd;
  opposite: LinkEnd;
  id: string;
  binding: string;
  reverse: boolean;
};
type LinkRoute = { link: Link; binding: string; from: LinkEnd; to: LinkEnd };
type Stem = {
  from: number;
  to: number;
  junction?: number;
  participant: Participant;
};

const views = ["timeline", "flow"] as const;
const emptyRouting = (): ViewRouting => ({ edges: {}, trunks: {} });
const own = <T>(
  record: Record<string, T> | undefined,
  key: string,
): T | undefined =>
  record && Object.hasOwn(record, key) ? record[key] : undefined;
const plain = ({ x, y }: Point): Point => ({ x, y });
const trunkKey = (axis: Axis) => (axis === "x" ? "xTrunk" : "yTrunk");
const format = (p: Point) => p.x + " " + p.y;
const midpoint = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

function resolvePoint(
  point: Waypoint,
  trunks: ViewRouting["trunks"],
): Waypoint {
  return {
    ...point,
    x: point.xTrunk ? (own(trunks, point.xTrunk) ?? point.x) : point.x,
    y: point.yTrunk ? (own(trunks, point.yTrunk) ?? point.y) : point.y,
  };
}

function unique(points: Waypoint[]): Waypoint[] {
  // Adopt the stored waypoint when a live endpoint or a join coincides with it.
  const result: Waypoint[] = [];
  for (const point of points) {
    const previous = result.at(-1);
    if (previous && samePoint(previous, point)) {
      result[result.length - 1] = {
        x: point.x,
        y: point.y,
        ...(previous.xTrunk || point.xTrunk
          ? { xTrunk: point.xTrunk ?? previous.xTrunk }
          : {}),
        ...(previous.yTrunk || point.yTrunk
          ? { yTrunk: point.yTrunk ?? previous.yTrunk }
          : {}),
      };
    } else result.push(point);
  }
  return result;
}

function rebind(end: Terminal, anchor: Waypoint): Waypoint[] {
  const lead = end.lead;
  if (lead.x === anchor.x || lead.y === anchor.y)
    return [plain(end.port), lead];
  const perpendicular = otherAxis(end.axis);
  const join = { ...lead, [perpendicular]: anchor[perpendicular] };
  const reference = anchor[trunkKey(perpendicular)];
  if (reference) Object.assign(join, { [trunkKey(perpendicular)]: reference });
  return [plain(end.port), lead, join];
}

function routeBoxes(
  project: Project,
  view: RouteView,
  rects?: ReadonlyMap<string, Rect>,
) {
  return new Map(
    project.events.map((event) => {
      const card = cardRect(event);
      return [
        event.id,
        rects?.get(event.id) ??
          (view === "flow" ? { ...card, ...event.flow } : card),
      ];
    }),
  );
}

function priorJoint(
  member: BundleMember,
  previous: ViewRouting,
): Point | undefined {
  const saved = own(previous.edges, member.id);
  const { terminal } = member.end;
  if (
    saved?.mode !== "auto" ||
    member.binding !== saved.binding ||
    !samePoint(terminal.port, member.reverse ? saved.end : saved.start)
  )
    return;
  const points = member.reverse ? [...saved.points].reverse() : saved.points;
  const across = otherAxis(terminal.axis);
  const turn = points.findIndex(
    (point) => point[across] !== terminal.port[across],
  );
  const joint = points[turn - 1];
  if (joint && fitsTerminal(terminal, joint)) return joint;
}

function edgeBinding(link: Link) {
  return JSON.stringify([
    link.source,
    link.sourceHandle || "right",
    link.target,
    link.targetHandle || "left",
  ]);
}

function collectLinks(
  project: Project,
  boxes: ReadonlyMap<string, Rect>,
  previous: ViewRouting,
) {
  const kind = new Map(project.events.map((event) => [event.id, event.kind]));
  const bundles = new Map<string, BundleMember[]>();
  const links: LinkRoute[] = [];
  for (const link of project.edges) {
    const a = boxes.get(link.source),
      b = boxes.get(link.target);
    if (!a || !b) continue;
    const sourceHandle = link.sourceHandle || "right",
      targetHandle = link.targetHandle || "left";
    const color = link.color.trim().toLowerCase();
    const from = {
      terminal: terminal(a, kind.get(link.source) ?? "event", sourceHandle),
      rect: a,
      bundle: JSON.stringify(["source", link.source, sourceHandle, color]),
    };
    const to = {
      terminal: terminal(b, kind.get(link.target) ?? "event", targetHandle),
      rect: b,
      bundle: JSON.stringify(["target", link.target, targetHandle, color]),
    };
    const binding = edgeBinding(link);
    links.push({ link, binding, from, to });
    if (link.style !== "step") continue;
    for (const [end, opposite] of [
      [from, to],
      [to, from],
    ]) {
      const member = {
        end,
        opposite,
        id: link.id,
        binding,
        reverse: end === to,
      };
      const bucket = bundles.get(end.bundle);
      if (bucket) bucket.push(member);
      else bundles.set(end.bundle, [member]);
    }
  }
  for (const bucket of bundles.values()) {
    if (bucket.length < 2) continue;
    const { axis, direction, lead } = bucket[0].end.terminal;
    const distances = bucket
      .map(
        ({ opposite }) =>
          (opposite.terminal.lead[axis] - lead[axis]) * direction,
      )
      .filter((distance) => distance > 0);
    const reach = distances.length
      ? Math.min(96, Math.min(...distances) / 2)
      : 26;
    const joint = bucket
      .map((member) => priorJoint(member, previous))
      .find(Boolean) ?? { ...lead, [axis]: lead[axis] + direction * reach };
    for (const member of bucket) member.end.joint = joint;
  }
  return { links, bundles };
}

function usedTrunks(
  edges: ViewRouting["edges"],
  values: ViewRouting["trunks"],
) {
  const used = new Map<string, number>();
  for (const edge of Object.values(edges))
    for (const point of edge.points)
      for (const key of [point.xTrunk, point.yTrunk]) {
        const value = key && own(values, key);
        if (key && typeof value === "number") used.set(key, value);
      }
  return Object.fromEntries(used);
}

function stepPath(
  link: LinkRoute,
  saved: SavedRoute,
  trunks: ViewRouting["trunks"],
) {
  const { from, to } = link;
  const body = saved.points.map((p) => resolvePoint(p, trunks));
  return unique(
    saved.mode === "auto"
      ? [plain(from.terminal.port), ...body, plain(to.terminal.port)]
      : [
          ...rebind(from.terminal, body[0]),
          ...body,
          ...rebind(to.terminal, body.at(-1)!).reverse(),
        ],
  );
}

function layoutRoutes(
  project: Project,
  view: RouteView,
  rects: ReadonlyMap<string, Rect> | undefined,
  previous: ViewRouting,
) {
  const boxes = routeBoxes(project, view, rects);
  const { links, bundles } = collectLinks(project, boxes, previous);
  const paths = new Map<string, RoutedPath>();
  const accepted = new Map<string, SavedRoute>();
  for (const link of links) {
    if (link.link.style !== "step") continue;
    const { from, to, binding } = link;
    const prior = own(previous.edges, link.link.id);
    const single = bundles.get(from.bundle) ?? [],
      incoming = bundles.get(to.bundle) ?? [];
    const bundleSignature = JSON.stringify([
      single.map((member) => member.id).sort(),
      incoming.map((member) => member.id).sort(),
    ]);
    let saved: SavedRoute;
    if (prior?.binding === binding && prior.mode === "manual") saved = prior;
    else {
      const obstacles = [...boxes]
        .filter(([id]) => id !== link.link.source && id !== link.link.target)
        .map(([, box]) => box);
      const limits = [...obstacles, from.rect, to.rect];
      const start = plain(from.terminal.port),
        end = plain(to.terminal.port);
      if (
        prior?.mode === "auto" &&
        prior.binding === binding &&
        prior.bundles === bundleSignature &&
        samePoint(prior.start, start) &&
        samePoint(prior.end, end) &&
        fitsTerminal(from.terminal, prior.points[0]) &&
        fitsTerminal(to.terminal, prior.points.at(-1)!) &&
        routeClear(prior.points, limits) &&
        routeClear([start, prior.points[0]], [...obstacles, to.rect]) &&
        routeClear([prior.points.at(-1)!, end], [...obstacles, from.rect])
      )
        saved = prior;
      else {
        const points = orthogonalRoute(
          {
            from: from.terminal,
            to: to.terminal,
            fromJoint: from.joint,
            toJoint: to.joint,
          },
          obstacles,
          [from.rect, to.rect],
        );
        saved = {
          mode: "auto",
          binding,
          bundles: bundleSignature,
          start,
          end,
          points,
        };
      }
    }
    accepted.set(link.link.id, saved);
    paths.set(link.link.id, {
      binding,
      points: stepPath(link, saved, previous.trunks),
    });
  }
  const edges = Object.fromEntries(accepted);
  const routing = { edges, trunks: usedTrunks(edges, previous.trunks) };
  return { routing, paths, links, bundles };
}

function recordStem(result: Map<number, Stem[]>, index: number, stem: Stem) {
  const stems = result.get(index);
  if (stems) stems.push(stem);
  else result.set(index, [stem]);
}

/** Follow the coincident part of the paths from their shared endpoint. */
function overlap(
  result: Map<number, Stem[]>,
  ownPath: RoutedPath,
  peerPath: RoutedPath,
  edgeId: string,
  reversed: boolean,
) {
  const a = ownPath.points,
    b = peerPath.points,
    step = reversed ? -1 : 1;
  let i = reversed ? a.length - 1 : 0,
    j = reversed ? b.length - 1 : 0;
  let current: Point = a[i];
  let stemAxis: Axis | undefined;
  if (!samePoint(current, b[j])) return;
  while (a[i + step] && b[j + step]) {
    const nextA = a[i + step],
      nextB = b[j + step];
    const axis = along(current, nextA);
    if (axis !== along(current, nextB)) return;
    if (
      Math.sign(nextA[axis] - current[axis]) !==
      Math.sign(nextB[axis] - current[axis])
    ) {
      // Opposite sides of a T use the same trunk coordinate even if their
      // visible parts only meet at the junction.
      const index = Math.min(j, j + step);
      if (stemAxis && axis !== stemAxis && index > 0 && index < b.length - 2) {
        recordStem(result, Math.min(i, i + step), {
          from: Math.min(current[axis], nextA[axis]),
          to: Math.max(current[axis], nextA[axis]),
          junction: current[axis],
          participant: {
            edgeId,
            index,
            ...peerPath,
            span: { a: current, b: nextB },
          },
        });
      }
      return;
    }
    const first =
      delta(current, nextA) <= delta(current, nextB) ? nextA : nextB;
    const index = Math.min(i, i + step);
    recordStem(result, index, {
      from: Math.min(current[axis], first[axis]),
      to: Math.max(current[axis], first[axis]),
      participant: { edgeId, index: Math.min(j, j + step), ...peerPath },
    });
    if (samePoint(first, nextA)) i += step;
    if (samePoint(first, nextB)) j += step;
    stemAxis = axis;
    current = first;
  }
}

function trimOppositeStems(stems: Stem[], axis: Axis) {
  const nearest = new Map<number, number>();
  for (const { junction, participant } of stems) {
    if (junction === undefined || !participant.span) continue;
    const end = participant.span.b[axis],
      prior = nearest.get(junction);
    if (
      prior === undefined ||
      Math.abs(end - junction) < Math.abs(prior - junction)
    )
      nearest.set(junction, end);
  }
  return stems.map((stem) => {
    const { junction, participant } = stem,
      span = participant.span;
    if (junction === undefined || !span) return stem;
    const b = { ...span.b, [axis]: nearest.get(junction)! };
    return { ...stem, participant: { ...participant, span: { a: span.a, b } } };
  });
}

function makeSegments(
  { link, from, to }: LinkRoute,
  { paths, bundles }: ReturnType<typeof layoutRoutes>,
) {
  const path = paths.get(link.id)!;
  const stems = new Map<number, Stem[]>();
  for (const end of [from, to]) {
    for (const member of bundles.get(end.bundle) ?? []) {
      const peer = paths.get(member.id);
      if (member.id !== link.id && peer)
        overlap(stems, path, peer, member.id, end === to);
    }
  }
  const segments: RouteSegment[] = [];
  const { points } = path;
  for (let index = 1; index < points.length - 2; index += 1) {
    const a = points[index],
      b = points[index + 1],
      axis = along(a, b);
    const start = Math.min(a[axis], b[axis]),
      end = Math.max(a[axis], b[axis]);
    const peers = trimOppositeStems(stems.get(index) ?? [], axis);
    const cuts = [
      ...new Set([start, end, ...peers.flatMap(({ from, to }) => [from, to])]),
    ].sort((x, y) => x - y);
    for (let i = 1; i < cuts.length; i += 1) {
      const from = cuts[i - 1],
        to = cuts[i];
      if (to - from < 0.01) continue;
      const members = new Map<string, Participant>([
        [link.id, { edgeId: link.id, index, ...path }],
      ]);
      for (const stem of peers)
        if (
          stem.from <= from &&
          stem.to >= to &&
          (stem.junction === undefined ||
            stem.junction === from ||
            stem.junction === to)
        )
          members.set(stem.participant.edgeId, stem.participant);
      segments.push({
        id: index + ":" + i,
        axis,
        a: { ...plain(a), [axis]: from },
        b: { ...plain(a), [axis]: to },
        members: [...members.values()],
      });
    }
  }
  return segments;
}

function labelPosition(points: Point[], segments: RouteSegment[]) {
  const single = segments.filter((s) => s.members.length === 1);
  const candidates = single.length ? single : segments;
  const longest = candidates.reduce<RouteSegment | undefined>(
    (best, s) => (!best || delta(s.a, s.b) > delta(best.a, best.b) ? s : best),
    undefined,
  );
  return longest
    ? midpoint(longest.a, longest.b)
    : midpoint(points[0], points.at(-1)!);
}

function otherPath(style: Link["style"], start: PortPoint, end: PortPoint) {
  return style === "smooth"
    ? "M " +
        format(start) +
        " C " +
        format({ x: start.x + start.dx * 60, y: start.y + start.dy * 60 }) +
        " " +
        format({ x: end.x + end.dx * 60, y: end.y + end.dy * 60 }) +
        " " +
        format(end)
    : "M " + format(start) + " L " + format(end);
}

export function deriveRoutes(
  project: Project,
  view: RouteView,
  rects?: ReadonlyMap<string, Rect>,
  preview?: RouteDragPreview,
): DerivedRoutes {
  const seed = project.routing?.[view] ?? emptyRouting();
  const layout = layoutRoutes(
    project,
    view,
    rects,
    preview ? shiftSegment(seed, preview) : seed,
  );
  const edges = new Map<string, RouteGeometry>();
  for (const item of layout.links) {
    const step = layout.paths.get(item.link.id);
    const start = item.from.terminal.port,
      end = item.to.terminal.port;
    const points = step ? step.points.map(plain) : [plain(start), plain(end)];
    const segments = step ? makeSegments(item, layout) : [];
    edges.set(item.link.id, {
      path: step
        ? "M " + points.map(format).join(" L ")
        : otherPath(item.link.style, start, end),
      label: labelPosition(points, segments),
      points,
      segments,
    });
  }
  return { edges, routing: layout.routing };
}

function movedWaypoints(
  participant: Participant,
  segment: RouteSegment,
  offset: number,
  ref?: string,
) {
  const { index, points } = participant;
  const { axis } = segment,
    span = participant.span ?? segment,
    [low, high] =
      span.a[axis] < span.b[axis] ? [span.a, span.b] : [span.b, span.a],
    normal = otherAxis(axis);
  const a = points[index],
    b = points[index + 1];
  const [from, to] = a[axis] <= b[axis] ? [low, high] : [high, low];
  const normalRef = trunkKey(normal);
  function cut(point: Point, existing: Waypoint): Waypoint {
    if (samePoint(point, existing)) return existing;
    const reference = existing[normalRef];
    return reference
      ? { ...plain(point), [normalRef]: reference }
      : plain(point);
  }
  function move(point: Point, existing: Waypoint) {
    const next: Waypoint = {
      ...existing,
      [axis]: point[axis],
      [normal]: point[normal] + offset,
    };
    if (!samePoint(point, existing)) delete next[trunkKey(axis)];
    if (ref) next[normalRef] = ref;
    else delete next[normalRef];
    return next;
  }
  return unique([
    ...points.slice(1, index),
    ...(!samePoint(a, from)
      ? [a, cut(from, a)]
      : index > 1 && along(points[index - 1], a) === axis
        ? [a]
        : []),
    move(from, a),
    move(to, b),
    ...(!samePoint(b, to)
      ? [cut(to, b), b]
      : index + 2 < points.length - 1 && along(b, points[index + 2]) === axis
        ? [b]
        : []),
    ...points.slice(index + 2, -1),
  ]);
}

function shiftSegment(
  previous: ViewRouting,
  { segment, delta: offset }: RouteDragPreview,
): ViewRouting {
  if (!Number.isFinite(offset) || offset === 0) return previous;
  const trunks = { ...previous.trunks };
  let ref: string | undefined;
  if (segment.members.length > 1) {
    const key = JSON.stringify([
      segment.axis,
      ...segment.members.map((m) => [m.edgeId, m.index]).sort(),
    ]);
    ref = key;
    for (let i = 1; Object.hasOwn(trunks, ref); i += 1) ref = key + ":" + i;
    const normal = otherAxis(segment.axis);
    trunks[ref] = segment.a[normal] + offset;
  }
  const edges = {
    ...previous.edges,
    ...Object.fromEntries(
      segment.members.map((member) => [
        member.edgeId,
        {
          mode: "manual",
          binding: member.binding,
          points: movedWaypoints(member, segment, offset, ref),
        } satisfies SavedRoute,
      ]),
    ),
  };
  return { edges, trunks: usedTrunks(edges, trunks) };
}

export function moveRouteSegment(
  project: Project,
  view: RouteView,
  preview: RouteDragPreview,
) {
  if (!preview.delta) return;
  const next = shiftSegment(project.routing?.[view] ?? emptyRouting(), preview);
  project.routing = { ...project.routing, [view]: next };
}

export function acceptProjectRoutes(project: Project) {
  for (const view of views) {
    const before = project.routing?.[view] ?? emptyRouting();
    const { routing } = layoutRoutes(project, view, undefined, before);
    const beforeIds = Object.keys(before.edges),
      afterIds = Object.keys(routing.edges);
    if (
      beforeIds.length === afterIds.length &&
      afterIds.every(
        (id) => own(before.edges, id) === own(routing.edges, id),
      ) &&
      Object.keys(before.trunks).length === Object.keys(routing.trunks).length
    )
      continue;
    project.routing = { ...project.routing, [view]: routing };
  }
}

export function resetEdgeRouting(
  project: Project,
  view: RouteView,
  id: string,
) {
  const previous = project.routing?.[view];
  const entry = own(previous?.edges, id);
  if (!previous || !entry) return;
  const refs = new Set(
    entry.points.flatMap((p) => [p.xTrunk, p.yTrunk]).filter(Boolean),
  );
  const edges = Object.fromEntries(
    Object.entries(previous.edges).filter(
      ([edgeId, route]) =>
        edgeId !== id &&
        !route.points.some((p) => refs.has(p.xTrunk) || refs.has(p.yTrunk)),
    ),
  );
  project.routing = {
    ...project.routing,
    [view]: { edges, trunks: usedTrunks(edges, previous.trunks) },
  };
}

/** Duplicate hand-adjusted layouts in a new coordinate system. Auto routes are
 * accepted against the new project's cards when the paste commits. */
export function pasteManualRouting(
  project: Project,
  source: ProjectRouting | undefined,
  edgeIds: ReadonlyMap<string, string>,
  offsets: Record<RouteView, Point>,
) {
  if (!source || !edgeIds.size) return;
  const links = new Map(project.edges.map((edge) => [edge.id, edge]));
  for (const view of views) {
    const from = source[view];
    if (!from) continue;
    const copies: { edge: Link; route: SavedRoute }[] = [];
    const uses = new Map<string, number>();
    for (const [oldId, nextId] of edgeIds) {
      const route = own(from.edges, oldId),
        edge = links.get(nextId);
      if (route?.mode !== "manual" || !edge || edge.style !== "step") continue;
      copies.push({ edge, route });
      for (const axis of ["x", "y"] as const) {
        const key = trunkKey(axis);
        const refs = new Set(route.points.map((point) => point[key]));
        for (const ref of refs)
          if (ref) {
            const id = JSON.stringify([axis, ref]);
            uses.set(id, (uses.get(id) ?? 0) + 1);
          }
      }
    }
    if (!copies.length) continue;
    const previous = project.routing?.[view] ?? emptyRouting();
    const trunks = { ...previous.trunks };
    const remapped = new Map<string, string>();
    const shift = offsets[view];
    const edges = copies.map(({ edge, route }) => {
      const points = route.points.map((original) => {
        const p = resolvePoint(original, from.trunks);
        const next: Waypoint = { x: p.x + shift.x, y: p.y + shift.y };
        for (const axis of ["x", "y"] as const) {
          const key = trunkKey(axis),
            ref = p[key];
          if (!ref) continue;
          const id = JSON.stringify([axis, ref]);
          if ((uses.get(id) ?? 0) < 2) continue;
          let mapped = remapped.get(id);
          if (!mapped) {
            mapped = JSON.stringify(["paste", edge.id, remapped.size]);
            remapped.set(id, mapped);
            trunks[mapped] = next[axis];
          }
          next[key] = mapped;
        }
        return next;
      });
      return [
        edge.id,
        {
          mode: "manual",
          binding: edgeBinding(edge),
          points,
        } satisfies SavedRoute,
      ] as const;
    });
    project.routing = {
      ...project.routing,
      [view]: {
        edges: { ...previous.edges, ...Object.fromEntries(edges) },
        trunks,
      },
    };
  }
}

const invalidRouting = (): never => {
  throw new Error("项目布线布局格式或引用无效");
};
function routingRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalidRouting();
  return value as Record<string, unknown>;
}
const numeric = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function readPoint(value: unknown, trunks?: ViewRouting["trunks"]): Waypoint {
  const { x, y, xTrunk, yTrunk } = routingRecord(value);
  if (!numeric(x) || !numeric(y)) return invalidRouting();
  const point: Waypoint = { x, y };
  for (const [key, ref] of [
    ["xTrunk", xTrunk],
    ["yTrunk", yTrunk],
  ] as const) {
    if (ref === undefined) continue;
    if (typeof ref !== "string" || !ref || own(trunks, ref) === undefined)
      return invalidRouting();
    point[key] = ref;
  }
  return point;
}

/** Read the optional layout in a version 1 backup and validate declared references. */
export function readProjectRouting(
  value: unknown,
  links?: readonly Link[],
): ProjectRouting | undefined {
  if (value === undefined) return;
  const raw = routingRecord(value);
  if (Object.keys(raw).some((key) => key !== "timeline" && key !== "flow"))
    return invalidRouting();
  const bindings =
    links &&
    new Map(
      links
        .filter((edge) => edge.style === "step")
        .map((edge) => [edge.id, edgeBinding(edge)]),
    );
  const result: ProjectRouting = {};
  for (const view of views) {
    if (!Object.hasOwn(raw, view)) continue;
    const data = routingRecord(raw[view]);
    const trunks = Object.fromEntries(
      Object.entries(routingRecord(data.trunks)).map(([key, value]) => [
        key,
        numeric(value) ? value : invalidRouting(),
      ]),
    );
    const edges = new Map<string, SavedRoute>();
    const axes = new Map<string, Axis>();
    for (const [id, candidate] of Object.entries(routingRecord(data.edges))) {
      const {
        binding,
        mode,
        points: waypoints,
        bundles,
        start,
        end,
      } = routingRecord(candidate);
      if (
        typeof binding !== "string" ||
        (bindings && bindings.get(id) !== binding) ||
        !Array.isArray(waypoints) ||
        !waypoints.length
      )
        return invalidRouting();
      if (mode !== "manual" && mode !== "auto") return invalidRouting();
      const points = waypoints.map((point) =>
        readPoint(point, mode === "manual" ? trunks : undefined),
      );
      const resolved = points.map((point) => resolvePoint(point, trunks));
      if (
        resolved.some(
          (point, i) =>
            i > 0 &&
            point.x !== resolved[i - 1].x &&
            point.y !== resolved[i - 1].y,
        )
      )
        return invalidRouting();
      if (mode === "manual") {
        for (const point of points)
          for (const axis of ["x", "y"] as const) {
            const ref = point[trunkKey(axis)];
            if (ref === undefined) continue;
            const existing = axes.get(ref);
            if (existing && existing !== axis) return invalidRouting();
            axes.set(ref, axis);
          }
        edges.set(id, { mode, binding, points });
      } else {
        if (typeof bundles !== "string") return invalidRouting();
        edges.set(id, {
          mode,
          binding,
          points,
          bundles,
          start: readPoint(start),
          end: readPoint(end),
        });
      }
    }
    if (Object.keys(trunks).length !== axes.size) return invalidRouting();
    if (edges.size) result[view] = { edges: Object.fromEntries(edges), trunks };
  }
  return Object.keys(result).length ? result : undefined;
}
