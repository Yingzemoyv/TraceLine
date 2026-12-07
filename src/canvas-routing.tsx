import { BaseEdge, type Edge, type EdgeProps } from "@xyflow/react";
import { isDraft, original } from "immer";
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { trackPointer } from "./canvas-pointer";
import type { Edit, Point, Project } from "./model";
import {
  moveRouteSegment,
  type RouteDragPreview,
  type RouteGeometry,
  type RouteSegment,
} from "./routing";

type SegmentDrag = (
  event: PointerEvent<SVGGElement>,
  segment: RouteSegment,
) => void;
type RoutedData = {
  geometry?: RouteGeometry;
  onSegmentDrag?: SegmentDrag;
};

type RouteBasis = Pick<
  Project,
  "id" | "updatedAt" | "events" | "groups" | "edges" | "routing"
>;

function sameBasis(a: RouteBasis, b: RouteBasis) {
  return (
    a.id === b.id &&
    a.updatedAt === b.updatedAt &&
    a.events === b.events &&
    a.groups === b.groups &&
    a.edges === b.edges &&
    a.routing === b.routing
  );
}

export function useRouteDrag(
  project: Project,
  view: "timeline" | "flow",
  commit: (edit: Edit) => void,
  toCanvas: (point: Point) => Point,
) {
  const { id, updatedAt, events, groups, edges, routing } = project;
  const basis = useMemo(
    () => ({ id, updatedAt, events, groups, edges, routing }),
    [id, updatedAt, events, groups, edges, routing],
  );
  const [gesture, setGesture] = useState<{
    basis: RouteBasis;
    preview: RouteDragPreview;
  }>();
  const active = useRef<() => void>(undefined);
  useLayoutEffect(() => () => active.current?.(), [basis, view]);

  const onSegmentDrag = useCallback<SegmentDrag>(
    (event, segment) => {
      if (event.button !== 0) return;
      active.current?.();
      const axis = segment.axis === "x" ? "y" : "x";
      const before = toCanvas({ x: event.clientX, y: event.clientY })[axis];
      const initialClient = axis === "x" ? event.clientX : event.clientY;
      let offset = 0;
      active.current = trackPointer(
        event,
        (next) => {
          const client = axis === "x" ? next.clientX : next.clientY;
          offset =
            Math.abs(client - initialClient) < 2
              ? 0
              : toCanvas({ x: next.clientX, y: next.clientY })[axis] - before;
          setGesture(
            offset ? { basis, preview: { segment, delta: offset } } : undefined,
          );
        },
        (save) => {
          active.current = undefined;
          setGesture(undefined);
          if (save && offset)
            commit((draft) => {
              // The workspace may have accepted an edit before React renders it.
              const current = isDraft(draft)
                ? (original(draft) ?? draft)
                : draft;
              if (sameBasis(basis, current))
                moveRouteSegment(draft, view, { segment, delta: offset });
            });
        },
      );
    },
    [basis, commit, toCanvas, view],
  );

  return {
    preview: gesture?.basis === basis ? gesture.preview : undefined,
    onSegmentDrag,
  };
}

export function RoutedEdge(props: EdgeProps<Edge<RoutedData>>) {
  const { geometry, onSegmentDrag } = props.data ?? {};
  const start = { x: props.sourceX, y: props.sourceY };
  const end = { x: props.targetX, y: props.targetY };
  const label = geometry?.label ?? {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2,
  };
  return (
    <>
      <BaseEdge
        id={props.id}
        path={geometry?.path ?? `M ${start.x} ${start.y} L ${end.x} ${end.y}`}
        markerEnd={props.markerEnd}
        style={props.style}
        label={props.label}
        labelX={label.x}
        labelY={label.y}
      />
      {props.selected &&
        onSegmentDrag &&
        geometry?.segments.map((segment) => {
          const { a, b, axis } = segment;
          const shared = segment.members.length > 1;
          const title = shared ? "拖动共享主干" : "拖动线段";
          return (
            <g
              key={segment.id}
              className="tl-route-segment nodrag nopan"
              data-route-segment={segment.id}
              data-shared={shared ? "true" : "false"}
              data-axis={axis}
              style={{
                cursor: axis === "x" ? "ns-resize" : "ew-resize",
                touchAction: "none",
              }}
              onPointerDown={(event) => onSegmentDrag(event, segment)}
              onClick={(event) => event.stopPropagation()}
            >
              <title>{title}</title>
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="transparent"
                strokeWidth={12}
                vectorEffect="non-scaling-stroke"
                pointerEvents="stroke"
              />
              <circle
                cx={(a.x + b.x) / 2}
                cy={(a.y + b.y) / 2}
                r={shared ? 4.5 : 3.5}
                fill={shared ? "#365aae" : "white"}
                stroke={shared ? "white" : "#365aae"}
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            </g>
          );
        })}
    </>
  );
}
