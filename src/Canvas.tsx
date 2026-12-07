import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Background,
  ConnectionMode,
  MarkerType,
  ViewportPortal,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  useReactFlow,
  useNodesInitialized,
  type Node,
  type Edge,
  type Viewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { EventItem, Group, Point, Project } from "./model";
import {
  applyMove,
  cardRect,
  clampGroupRect,
  dropGroups,
  minuteDelta,
  resizeCardLayout,
  fitGroups,
  groupAt,
  groupRect,
  resizeGroup,
  type Rect,
} from "./layout";
import { canvasNodeTypes, type CardNode, type GroupSide } from "./CanvasNodes";
import { trackPointer } from "./canvas-pointer";
import {
  dateMarkers,
  formatRange,
  formatTime,
  MINUTE,
  PIXELS_PER_MINUTE,
  ticks,
  toTime,
  toX,
} from "./time";
import { RoutedEdge, useRouteDrag } from "./canvas-routing";
import { deriveRoutes } from "./routing";
import StickyNotes, { defaultNotePosition } from "./StickyNotes";
import { NOTE_HEIGHT, NOTE_WIDTH } from "./notes";
import { Flag } from "lucide-react";
import "./canvas.css";

export interface CanvasAPI {
  zoom: (factor: number) => void;
  fit: () => void;
  locate: (time: number, id?: string) => void;
  center: () => { time: number; y: number };
}
type Props = {
  project: Project;
  view: "timeline" | "flow";
  selection: string[];
  select: (ids: string[]) => void;
  commit: (edit: (p: Project) => void) => void;
  create: (
    kind: "event" | "decision" | "group",
    time: number,
    y: number,
    flow?: { x: number; y: number },
  ) => void;
  inspect: (id: string, tab?: "info" | "note") => void;
  menu: (
    id: string | null,
    x: number,
    y: number,
    time: number,
    worldY: number,
  ) => void;
  api: React.RefObject<CanvasAPI | null>;
};
type Drag = {
  lead: string;
  selected: string[];
  moved: Set<string>;
  originals: Map<string, Point>;
  groups: Group[];
};
const edgeTypes = { routed: RoutedEdge };

function CanvasInner({
  project,
  view,
  selection,
  select,
  commit,
  create,
  inspect,
  menu,
  api,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const rf = useReactFlow();
  const [nodes, setNodes] = useState<CardNode[]>([]);
  const [vp, setVp] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [size, setSize] = useState({ width: 1000, height: 600 });
  const [preview, setPreview] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const resizingCard = useRef<{ id: string; original: Rect } | null>(null);
  const cancelled = useRef(false);
  const pointerCleanup = useRef<(() => void) | null>(null);
  const [resizePreview, setResizePreview] = useState<{
    id: string;
    rect: Rect;
  } | null>(null);
  const [pinPreview, setPinPreview] = useState<{
    id: string;
    time: number;
    y: number;
  } | null>(null);
  useEffect(() => () => pointerCleanup.current?.(), []);
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (!drag.current && !resizingCard.current))
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancelled.current = true;
      const positions = drag.current?.originals;
      if (positions)
        setNodes((ns) =>
          ns.map((n) => ({
            ...n,
            position: positions.get(n.id) ?? n.position,
            className: undefined,
          })),
        );
      const resize = resizingCard.current;
      if (resize) {
        const { x, y, width, height } = resize.original;
        setNodes((ns) =>
          ns.map((n) =>
            n.id === resize.id
              ? {
                  ...n,
                  position: { x, y },
                  width,
                  height,
                  style: { ...n.style, width, height },
                }
              : n,
          ),
        );
      }
      setPreview(null);
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, []);
  const resize = useCallback(
    (id: string, side: GroupSide, e: React.PointerEvent) => {
      const g = project.groups.find((g) => g.id === id);
      if (!g || e.button !== 0) return;
      pointerCleanup.current?.();
      const original = groupRect(g);
      const start = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      let last = original;
      pointerCleanup.current = trackPointer(
        e,
        (event) => {
          const pos = rf.screenToFlowPosition({
            x: event.clientX,
            y: event.clientY,
          });
          const dx =
            Math.round((pos.x - start.x) / PIXELS_PER_MINUTE) *
            PIXELS_PER_MINUTE;
          const dy = pos.y - start.y;
          const next = { ...original };
          if (side === "left") {
            next.x += Math.min(dx, original.width - PIXELS_PER_MINUTE);
            next.width -= next.x - original.x;
          } else if (side === "right")
            next.width = Math.max(PIXELS_PER_MINUTE, original.width + dx);
          else if (side === "top") {
            next.y += Math.min(
              dy,
              original.height - Math.min(original.height, 32),
            );
            next.height -= next.y - original.y;
          } else
            next.height = Math.max(
              Math.min(original.height, 32),
              original.height + dy,
            );
          last = clampGroupRect(g, project.events, next);
          setResizePreview({ id, rect: last });
          if (side === "left" || side === "right")
            setPreview(
              formatTime(
                toTime(last.x + (side === "right" ? last.width : 0)),
                project.zone,
                true,
              ),
            );
        },
        (save) => {
          pointerCleanup.current = null;
          setResizePreview(null);
          setPreview(null);
          if (
            save &&
            (last.x !== original.x ||
              last.width !== original.width ||
              last.y !== original.y ||
              last.height !== original.height)
          )
            commit((p) => resizeGroup(p, id, last));
        },
      );
    },
    [project, rf, commit],
  );
  const dragPin = (id: string, e: React.PointerEvent) => {
    const item = project.events.find((ev) => ev.id === id);
    if (!item?.anchor || e.button !== 0) return;
    pointerCleanup.current?.();
    const start = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const y0 = item.anchor.y,
      time0 = item.time;
    let time = time0,
      y = y0;
    pointerCleanup.current = trackPointer(
      e,
      (event) => {
        const pos = rf.screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        });
        time = time0 + minuteDelta(pos.x - start.x);
        y = y0 + pos.y - start.y;
        setPinPreview({ id, time, y });
        setPreview(formatTime(time, project.zone, true));
      },
      (save) => {
        pointerCleanup.current = null;
        setPinPreview(null);
        setPreview(null);
        if (save && (time !== time0 || y !== y0))
          commit((p) => {
            const event = p.events.find((ev) => ev.id === id);
            if (event?.anchor) {
              event.time = time;
              event.anchor.y = y;
            }
          });
      },
    );
  };
  const edit = useCallback(
    (id: string, title: string) =>
      commit((p) => {
        const item = p.events.find((e) => e.id === id);
        if (item) {
          item.title = title;
          if (item.groupId) fitGroups(p, [item.groupId]);
        }
      }),
    [commit],
  );
  const resizeCard = useCallback(
    (
      id: string,
      rect: { x: number; y: number; width: number; height: number },
    ) => {
      resizingCard.current = null;
      if (cancelled.current) {
        cancelled.current = false;
        return;
      }
      commit((p) => {
        const item = p.events.find((e) => e.id === id);
        if (!item) return;
        resizeCardLayout(item, rect, view);
        if (item.groupId) fitGroups(p, [item.groupId]);
      });
    },
    [commit, view],
  );
  const updateEvent = useCallback((id: string, patch: Partial<EventItem>) => {
    commit((p) => {
      const event = p.events.find((item) => item.id === id);
      if (event) Object.assign(event, patch);
    });
  }, [commit]);
  const openNote = useCallback((id: string) => {
    const node = rf.getNode(id);
    if (!node) return;
    const rect = { x: node.position.x, y: node.position.y,
      w: node.width ?? node.measured?.width ?? 0,
      h: node.height ?? node.measured?.height ?? 0 };
    commit((p) => {
      const event = p.events.find((item) => item.id === id);
      if (!event) return;
      const previous = event.notesLayout?.[view];
      let position = previous ?? defaultNotePosition(rect);
      if (!previous) {
        const occupied = p.events.flatMap((item) => {
          const note = item.notesLayout?.[view];
          return note?.open ? [note] : [];
        });
        const overlaps = (candidate: Point) => occupied.some((note) =>
          candidate.x < note.x + NOTE_WIDTH && candidate.x + NOTE_WIDTH > note.x &&
          candidate.y < note.y + NOTE_HEIGHT && candidate.y + NOTE_HEIGHT > note.y);
        const candidates = [position, {x: rect.x - NOTE_WIDTH - 16, y: rect.y},
          {x: rect.x, y: rect.y + rect.h + 16}, {x: rect.x, y: rect.y - NOTE_HEIGHT - 16}];
        let index = 0;
        while (index < occupied.length + 1) {
          candidates.push({x: position.x + (index + 1) * (NOTE_WIDTH + 16), y: position.y});
          index++;
        }
        position = candidates.find((candidate) => !overlaps(candidate)) ?? position;
      }
      event.notesLayout = { ...event.notesLayout, [view]: { ...position, open: true } };
    });
  }, [commit, rf, view]);
  useEffect(() => {
    if (drag.current || resizingCard.current) return;
    const groups: CardNode[] =
      view === "timeline"
        ? project.groups.map((g) => {
            const rect =
              resizePreview?.id === g.id ? resizePreview.rect : groupRect(g);
            const times = {
              start: toTime(rect.x),
              end: toTime(rect.x + rect.width),
            };
            return {
              id: g.id,
              type: "group",
              position: { x: rect.x, y: rect.y },
              width: rect.width,
              height: rect.height,
              style: { width: rect.width, height: rect.height },
              zIndex: -1,
              selected: selection.includes(g.id),
              data: {
                title: g.title,
                kind: "group",
                fill: g.fill,
                border: "",
                ink: "",
                time: times.start,
                end:
                  g.end == null && resizePreview?.id !== g.id
                    ? null
                    : times.end,
                range: formatRange(
                  times.start,
                  g.end == null && resizePreview?.id !== g.id
                    ? null
                    : times.end,
                  project.zone,
                  (size.width / vp.zoom / PIXELS_PER_MINUTE) * MINUTE,
                  toTime(-vp.x / vp.zoom),
                  toTime((size.width - vp.x) / vp.zoom),
                  Math.max(
                    0,
                    Math.min(size.width, toX(times.end) * vp.zoom + vp.x) -
                      Math.max(0, toX(times.start) * vp.zoom + vp.x),
                  ),
                ),
                zone: project.zone,
                selected: selection.includes(g.id),
                edit,
                inspect,
                resize,
              },
            };
          })
        : [];
    const cards: CardNode[] = project.events.map((e) => {
      const box = cardRect(e);
      return {
        id: e.id,
        type: "card",
        position: view === "timeline" ? { x: box.x, y: e.y } : e.flow,
        width: e.width,
        height: box.height,
        style: { width: e.width, height: box.height },
        selected: selection.includes(e.id),
        zIndex: selection.includes(e.id) ? 1 : 0,
        data: {
          width: e.width,
          height: box.height,
          title: e.title,
          kind: e.kind,
          fill: e.fill,
          border: e.border,
          ink: e.ink,
          time: e.time,
          zone: project.zone,
          selected: selection.includes(e.id),
          hasNote: Boolean(e.note.trim() || e.attachments.length),
          milestone: e.milestone,
          openNote,
          edit,
          inspect,
          resize,
          resizeStart: (id) => {
            cancelled.current = false;
            resizingCard.current = {
              id,
              original: view === "timeline" ? box : { ...box, ...e.flow },
            };
          },
          resizeCard,
        },
      };
    });
    setNodes((previous) => {
      const byId = new Map(previous.map((node) => [node.id, node]));
      return [...groups, ...cards].map((next) => {
        const old = byId.get(next.id);
        if (!old || old.type !== next.type) return next;
        // Retain React Flow measurements and unchanged node identity during previews.
        const sameData = Object.entries(next.data).every(
          ([key, value]) => key === "resizeStart" || old.data[key as keyof typeof old.data] === value,
        );
        if (sameData && old.position.x === next.position.x && old.position.y === next.position.y &&
            old.width === next.width && old.height === next.height &&
            old.selected === next.selected && old.zIndex === next.zIndex && !old.className)
          return old;
        return { ...old, ...next, measured: old.measured };
      });
    });
  }, [
    project,
    view,
    selection,
    resizePreview,
    edit,
    inspect,
    resize,
    resizeCard,
    openNote,
    size.width,
    vp.zoom,
    vp.x,
  ]);
  const rects = useMemo(() => {
    const result = new Map<string, Rect>();
    for (const e of project.events) {
      const box = cardRect(e);
      const node = nodes.find((n) => n.id === e.id);
      const position = node?.position ?? (view === "timeline" ? box : e.flow);
      result.set(e.id, { x: position.x, y: position.y,
        width: node?.width ?? box.width, height: node?.height ?? box.height });
    }
    return result;
  }, [nodes, project.events, view]);
  const noteRects = useMemo(() => Object.fromEntries([...rects].map(([id, r]) =>
    [id, { x: r.x, y: r.y, w: r.width, h: r.height }])), [rects]);
  const toCanvas = useCallback((point: Point) => rf.screenToFlowPosition(point), [rf]);
  const routeDrag = useRouteDrag(project, view, commit, toCanvas);
  const routes = useMemo(() => deriveRoutes(project, view, rects, routeDrag.preview),
    [project, view, rects, routeDrag.preview]);
  const edges: Edge[] = useMemo(
    () =>
      project.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        label: e.label,
        type: "routed",
        data: { geometry: routes.edges.get(e.id), onSegmentDrag: routeDrag.onSegmentDrag },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: e.color,
          width: 16,
          height: 16,
        },
        style: { stroke: e.color, strokeWidth: 2 },
        selected: selection.includes(e.id),
      })),
    [project.edges, selection, routes, routeDrag.onSegmentDrag],
  );
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const ro = new ResizeObserver(() =>
      setSize({ width: element.clientWidth, height: element.clientHeight }),
    );
    ro.observe(element);
    return () => ro.disconnect();
  }, []);
  const key = `traceline-camera:${project.id}:${view}`;
  const measured = useNodesInitialized();
  const positioned = useRef(false);
  const hasNodes =
    project.events.length > 0 ||
    (view === "timeline" && project.groups.length > 0);
  useEffect(() => {
    if (
      positioned.current ||
      !rf.viewportInitialized ||
      (hasNodes && !measured)
    )
      return;
    positioned.current = true;
    try {
      const camera = JSON.parse(
        localStorage.getItem(key) || "null",
      ) as Viewport | null;
      if (
        camera &&
        Number.isFinite(camera.x) &&
        Number.isFinite(camera.y) &&
        camera.zoom >= 0.002 &&
        camera.zoom <= 2
      ) {
        void rf.setViewport(camera);
        return;
      }
    } catch {
      /* Initialize a new camera for an unreadable saved viewport. */
    }
    if (hasNodes) void rf.fitView({ padding: 0.22, maxZoom: 1 });
    else
      void rf.setCenter(view === "timeline" ? toX(Date.now()) : 0, 100, {
        zoom: 1,
      });
  }, [key, rf, hasNodes, measured, view]);
  useImperativeHandle(
    api,
    () => ({
      zoom: (factor) =>
        void rf.zoomTo(Math.max(0.002, Math.min(2, rf.getZoom() * factor)), {
          duration: 180,
        }),
      fit: () => void rf.fitView({ padding: 0.22, maxZoom: 1, duration: 250 }),
      locate: (time, id) => {
        const event = project.events.find((e) => e.id === id);
        const pos =
          view === "flow" && event
            ? event.flow
            : {
                x: event ? cardRect(event).x + event.width / 2 : toX(time),
                y: event?.y ?? 150,
              };
        void rf.setCenter(pos.x, pos.y, {
          zoom: Math.max(rf.getZoom(), 0.7),
          duration: 300,
        });
      },
      center: () => {
        const p = rf.screenToFlowPosition({
          x: (root.current?.getBoundingClientRect().left ?? 0) + size.width / 2,
          y: (root.current?.getBoundingClientRect().top ?? 0) + size.height / 2,
        });
        return { time: toTime(p.x), y: p.y };
      },
    }),
    [api, rf, size, project.events, view],
  );
  const stamp = (x: number) => toTime((x - vp.x) / vp.zoom);
  const rulerTicks =
    view === "timeline"
      ? ticks(
          stamp(0),
          stamp(size.width),
          vp.zoom * PIXELS_PER_MINUTE,
          project.zone,
        )
      : [];
  const dates =
    view === "timeline"
      ? dateMarkers(
          stamp(0),
          stamp(size.width),
          vp.zoom * PIXELS_PER_MINUTE,
          project.zone,
        )
      : [];
  const overview = (() => {
    if (vp.zoom >= 0.28) return [];
    const placed: { x: number; y: number }[] = [];
    return project.events.map((e) => {
      const position = view === "timeline" ? cardRect(e) : e.flow;
      const x = position.x * vp.zoom + vp.x;
      let y = Math.max(
        90,
        Math.min(size.height - 20, position.y * vp.zoom + vp.y),
      );
      for (
        let i = 0;
        i < 30 &&
        placed.some((p) => Math.abs(p.x - x) < 140 && Math.abs(p.y - y) < 30);
        i++
      )
        y = Math.max(
          90,
          Math.min(
            size.height - 20,
            position.y * vp.zoom +
              vp.y +
              (i % 2 ? -1 : 1) * (Math.floor(i / 2) + 1) * 30,
          ),
        );
      placed.push({ x, y });
      return { event: e, position, x, y };
    });
  })();
  function beginDrag(node: Node, ids?: string[]) {
    if (drag.current) return;
    cancelled.current = false;
    const selected =
      ids ?? (selection.includes(node.id) ? selection : [node.id]);
    const moved = new Set(selected);
    if (view === "timeline")
      for (const e of project.events)
        if (e.groupId && moved.has(e.groupId)) moved.add(e.id);
    drag.current = {
      lead: node.id,
      selected,
      moved,
      originals: new Map(nodes.map((n) => [n.id, { ...n.position }])),
      groups: project.groups,
    };
  }
  function moveDrag(node: Node) {
    const d = drag.current,
      origin = d?.originals.get(node.id);
    if (!d || !origin || cancelled.current) return;
    const rawDx = node.position.x - origin.x;
    const dx =
      view === "timeline"
        ? (minuteDelta(rawDx) / MINUTE) * PIXELS_PER_MINUTE
        : rawDx;
    const dy = node.position.y - origin.y;
    const targets = new Set<string>();
    if (view === "timeline") {
      const candidates = dropGroups(d.groups, d.moved, dx, dy);
      for (const e of project.events) {
        if (!d.moved.has(e.id) || (e.groupId && d.moved.has(e.groupId)))
          continue;
        const box = cardRect(e);
        const gid = groupAt(
          candidates,
          { ...box, x: box.x + dx, y: box.y + dy },
          e.groupId,
        );
        if (gid) targets.add(gid);
      }
      const item = project.events.find((e) => e.id === node.id);
      const followGroup = item?.groupId && d.moved.has(item.groupId);
      const time = item
        ? item.time +
          (!item.anchor || followGroup ? (dx / PIXELS_PER_MINUTE) * MINUTE : 0)
        : toTime(origin.x + dx);
      setPreview(formatTime(time, project.zone, true));
    }
    setNodes((ns) =>
      ns.map((n) => {
        const pos = d.originals.get(n.id);
        if (pos && d.moved.has(n.id))
          return { ...n, position: { x: pos.x + dx, y: pos.y + dy } };
        if (n.type === "group")
          return {
            ...n,
            className: targets.has(n.id) ? "tl-group-target" : undefined,
          };
        return n;
      }),
    );
  }
  function endDrag(node: Node) {
    const d = drag.current,
      origin = d?.originals.get(node.id);
    if (!d || !origin) return;
    drag.current = null;
    setPreview(null);
    const rawDx = node.position.x - origin.x;
    const dx =
      view === "timeline"
        ? (minuteDelta(rawDx) / MINUTE) * PIXELS_PER_MINUTE
        : rawDx;
    const dy = node.position.y - origin.y;
    if (cancelled.current || (!dx && !dy)) {
      cancelled.current = false;
      setNodes((ns) =>
        ns.map((n) => ({
          ...n,
          position: d.originals.get(n.id) ?? n.position,
          className: undefined,
        })),
      );
      return;
    }
    commit((p) => applyMove(p, d.selected, dx, dy, view, d.groups));
  }
  const pins =
    view === "timeline"
      ? project.events.flatMap((e) => {
          if (!e.anchor || !selection.includes(e.id)) return [];
          const node = nodes.find((n) => n.id === e.id);
          if (!node) return [];
          const box = cardRect(e),
            moving = drag.current;
          const carried = e.groupId && moving?.moved.has(e.groupId);
          const editingPin = pinPreview?.id === e.id ? pinPreview : null;
          const x =
            toX(editingPin?.time ?? e.time) +
            (carried ? node.position.x - box.x : 0);
          const y =
            (editingPin?.y ?? e.anchor.y) +
            (carried ? node.position.y - box.y : 0);
          return [
            {
              id: e.id,
              x,
              y,
              color: e.border,
              title: e.title,
              cx: node.position.x + (node.width ?? box.width) / 2,
              cy: node.position.y + (node.height ?? box.height) / 2,
            },
          ];
        })
      : [];
  const visibleContent = nodes.some((node) => {
    const width = node.width ?? node.measured?.width ?? 0;
    const height = node.height ?? node.measured?.height ?? 0;
    const left = node.position.x * vp.zoom + vp.x;
    const top = node.position.y * vp.zoom + vp.y;
    return left < size.width && left + width * vp.zoom > 0 &&
      top < size.height && top + height * vp.zoom > (view === "timeline" ? 66 : 0);
  });
  const selectedEvent = project.events.find((event) => selection.includes(event.id));
  const point = (event: { clientX: number; clientY: number }) =>
    rf.screenToFlowPosition({ x: event.clientX, y: event.clientY });
  return (
    <div
      className={"tl-canvas" + (vp.zoom < 0.28 ? " tl-overview" : "")}
      ref={root}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).classList.contains("react-flow__pane")) {
          const p = point(e);
          create("event", toTime(p.x), p.y, p);
        }
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={canvasNodeTypes}
        edgeTypes={edgeTypes}
        minZoom={0.002}
        maxZoom={2}
        connectionMode={ConnectionMode.Loose}
        elevateNodesOnSelect={false}
        nodeDragThreshold={0}
        deleteKeyCode={null}
        multiSelectionKeyCode={["Shift", "Meta", "Control"]}
        selectionKeyCode="Shift"
        selectionOnDrag={false}
        panOnDrag={[0, 1, 2]}
        panOnScroll
        zoomOnScroll
        onNodesChange={(changes) => {
          const applicable = changes.filter(
            (change) =>
              !(
                (drag.current && change.type === "position") ||
                (resizingCard.current &&
                  cancelled.current &&
                  (change.type === "position" || change.type === "dimensions"))
              ),
          );
          if (applicable.length)
            setNodes((ns) => applyNodeChanges(applicable, ns) as CardNode[]);
        }}
        onSelectionEnd={() => {
          const ids = rf
            .getNodes()
            .filter((n) => n.selected)
            .map((n) => n.id);
          if (ids.length) select(ids);
        }}
        onNodeClick={(event, node) =>
          select(
            event.shiftKey || event.ctrlKey || event.metaKey
              ? selection.includes(node.id)
                ? selection.filter((id) => id !== node.id)
                : [...selection, node.id]
              : [node.id],
          )
        }
        onEdgeClick={(event, edge) =>
          select(
            event.shiftKey || event.ctrlKey || event.metaKey
              ? selection.includes(edge.id)
                ? selection.filter((id) => id !== edge.id)
                : [...selection, edge.id]
              : [edge.id],
          )
        }
        onPaneClick={() => select([])}
        onMove={(_, viewport) => setVp(viewport)}
        onMoveEnd={(_, viewport) => {
          setVp(viewport);
          if (positioned.current) localStorage.setItem(key, JSON.stringify(viewport));
        }}
        onNodeDragStart={(_, node) => beginDrag(node)}
        onNodeDrag={(_, node) => moveDrag(node)}
        onNodeDragStop={(_, node) => endDrag(node)}
        onSelectionDragStart={(_, items) => {
          if (items[0])
            beginDrag(
              items[0],
              items.map((n) => n.id),
            );
        }}
        onSelectionDrag={(_, items) => {
          const lead = items.find((n) => n.id === drag.current?.lead);
          if (lead) moveDrag(lead);
        }}
        onSelectionDragStop={(_, items) => {
          const lead = items.find((n) => n.id === drag.current?.lead);
          if (lead) endDrag(lead);
        }}
        onConnect={(connection) => {
          if (
            !connection.source ||
            !connection.target ||
            connection.source === connection.target
          )
            return;
          commit((p) => {
            p.edges.push({
              id: crypto.randomUUID(),
              source: connection.source!,
              target: connection.target!,
              sourceHandle: connection.sourceHandle ?? "right",
              targetHandle: connection.targetHandle ?? "left",
              label: "",
              color: "#6b78a1",
              style: "step",
            });
          });
        }}
        onNodeDoubleClick={(_, node) => {
          if (node.type === "group") inspect(node.id);
        }}
        onPaneContextMenu={(e) => {
          e.preventDefault();
          const p = point(e);
          menu(null, e.clientX, e.clientY, toTime(p.x), p.y);
        }}
        onNodeContextMenu={(e, node) => {
          e.preventDefault();
          const p = point(e);
          menu(node.id, e.clientX, e.clientY, toTime(p.x), p.y);
        }}
        onEdgeContextMenu={(e, edge) => {
          e.preventDefault();
          const p = point(e);
          menu(edge.id, e.clientX, e.clientY, toTime(p.x), p.y);
        }}
      >
        <ViewportPortal>
          <svg className="tl-anchor-wires" aria-hidden="true">
            {pins.map((pin) => (
              <line
                key={pin.id}
                x1={pin.x}
                y1={pin.y}
                x2={pin.cx}
                y2={pin.cy}
                stroke={pin.color}
                strokeDasharray="4 4"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
        </ViewportPortal>
        <Background color="#e2e7f1" gap={24} size={1} />
        <StickyNotes events={project.events} rects={noteRects} view={view} zoom={vp.zoom} updateEvent={updateEvent} />
      </ReactFlow>
      {pins.map((pin) => (
        <button
          key={pin.id}
          className="tl-anchor-pin"
          data-event-id={pin.id}
          aria-label={pin.title + "的时间锚点"}
          title={"拖动时间锚点 · " + pin.title}
          onPointerDown={(e) => dragPin(pin.id, e)}
          style={{
            left: pin.x * vp.zoom + vp.x,
            top: pin.y * vp.zoom + vp.y,
            borderColor: pin.color,
          }}
        />
      ))}
      {view === "timeline" && (
        <div
          className="tl-ruler"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const start = e.clientX,
              initial = rf.getViewport();
            const move = (event: PointerEvent) =>
              void rf.setViewport({
                ...initial,
                x: initial.x + event.clientX - start,
              });
            const up = () => {
              window.removeEventListener("pointermove", move);
              window.removeEventListener("pointerup", up);
            };
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up, { once: true });
          }}
        >
          {dates.map((d) => (
            <div
              className="tl-ruler-date"
              key={d.time}
              style={{ left: Math.max(8, toX(d.time) * vp.zoom + vp.x + 5) }}
            >
              {d.label}
            </div>
          ))}
          {rulerTicks.map((t) => (
            <div
              className="tl-tick"
              key={t.time}
              style={{ left: toX(t.time) * vp.zoom + vp.x }}
            >
              <span>{t.label}</span>
            </div>
          ))}
        </div>
      )}
      {vp.zoom < 0.28 && (
        <div className="tl-overview-layer">
          {overview.map(({ event: e, position, x, y }) => (
            <button
              key={e.id}
              title={`${e.title} · ${formatTime(e.time, project.zone, true)}`}
              style={{ left: x, top: y, borderColor: e.border }}
              onClick={() => {
                select([e.id]);
                void rf.setCenter(position.x, position.y, {
                  zoom: 0.75,
                  duration: 250,
                });
              }}
            >
              {e.milestone && <Flag className="tl-milestone" size={12} fill="currentColor" aria-label="里程碑" />} {e.title}
            </button>
          ))}
        </div>
      )}
      {positioned.current && hasNodes && !visibleContent && (
        <div className="tl-empty-view">
          <span>当前视野没有项目内容</span>
          <button onClick={() => void rf.fitView({ padding: 0.22, maxZoom: 1, duration: 250 })}>返回项目内容</button>
          {selectedEvent && <button onClick={() => api.current?.locate(selectedEvent.time, selectedEvent.id)}>定位到选中事件</button>}
        </div>
      )}
      {preview && <div className="tl-preview">{preview}</div>}
      <div className="tl-zoom-readout" aria-label="缩放比例">
        {vp.zoom < 0.01
          ? (vp.zoom * 100).toFixed(1)
          : Math.round(vp.zoom * 100)}
        %
      </div>
    </div>
  );
}

export default function Canvas(props: Props) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

