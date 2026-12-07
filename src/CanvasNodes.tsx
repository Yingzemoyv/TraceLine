import { memo, useEffect, useRef, useState } from "react";
import {
  Handle,
  NodeResizer,
  Position,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { MIN_CARD_WIDTH } from "./layout";
import { PORTS, portPoint } from "./ports";
import { formatTime } from "./time";
import { Flag, StickyNote } from "lucide-react";
import "./canvas-nodes.css";

export type GroupSide = "left" | "right" | "top" | "bottom";
type Data = {
  width?: number;
  height?: number;
  title: string;
  kind: string;
  fill: string;
  border: string;
  ink: string;
  time: number;
  end?: number | null;
  range?: string;
  zone: string;
  selected: boolean;
  hasNote?: boolean;
  milestone?: boolean;
  openNote?: (id: string) => void;
  edit: (id: string, title: string) => void;
  inspect: (id: string, tab?: "info" | "note") => void;
  resize: (id: string, side: GroupSide, e: React.PointerEvent) => void;
  resizeStart?: (id: string) => void;
  resizeCard?: (
    id: string,
    rect: { x: number; y: number; width: number; height: number },
  ) => void;
};
export type CardNode = Node<Data, "card" | "group">;

const Card = memo(function Card({
  id,
  data,
  width,
  height,
}: NodeProps<CardNode>) {
  const w = width ?? data.width ?? 100;
  const h = height ?? data.height ?? 64;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(data.title);
  const composing = useRef(false);
  useEffect(() => {
    if (!editing) setValue(data.title);
  }, [data.title, editing]);
  const save = () => {
    setEditing(false);
    if (value.trim() && value.trim() !== data.title)
      data.edit(id, value.trim());
    else setValue(data.title);
  };
  return (
    <div
      className={"tl-card " + (data.kind === "decision" ? "tl-decision" : "")}
      style={
        {
          "--fill": data.fill,
          "--border": data.border,
          "--ink": data.ink,
        } as React.CSSProperties
      }
    >
      {data.kind === "decision" && (
        <svg
          className="tl-diamond"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon
            points="50,0 100,50 50,100 0,50"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      <NodeResizer
        isVisible={data.selected && !editing}
        minWidth={MIN_CARD_WIDTH}
        minHeight={64}
        onResizeStart={() => data.resizeStart?.(id)}
        onResizeEnd={(_, rect) => data.resizeCard?.(id, rect)}
      />
      {PORTS.map((port) => {
        const point = portPoint({ x: 0, y: 0, w, h }, data.kind, port);
        const position = port.includes("top")
          ? Position.Top
          : port.includes("bottom")
            ? Position.Bottom
            : port === "left"
              ? Position.Left
              : Position.Right;
        return (
          <Handle
            key={port}
            id={port}
            type="source"
            position={position}
            className="tl-handle"
            style={
              {
                "--stem-angle": `${Math.atan2(-point.dy, -point.dx)}rad`,
                left: `calc(${(point.x / w) * 100}% + ${point.dx * 18}px)`,
                top: `calc(${(point.y / h) * 100}% + ${point.dy * 18}px)`,
              } as React.CSSProperties
            }
          />
        );
      })}
      <div className="tl-card-content">
        <span
          className="tl-card-time"
          title={formatTime(data.time, data.zone, true)}
        >
          {data.milestone && (
            <Flag
              className="tl-milestone"
              size={12}
              fill="currentColor"
              aria-label="里程碑"
            />
          )}{" "}
          {formatTime(data.time, data.zone)}
        </span>
        {editing ? (
          <input
            autoFocus
            className="nodrag nopan tl-inline"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onBlur={save}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !composing.current &&
                !e.nativeEvent.isComposing
              )
                save();
              if (e.key === "Escape") {
                setValue(data.title);
                setEditing(false);
                e.stopPropagation();
              }
            }}
          />
        ) : (
          <strong
            onDoubleClick={(e) => {
              e.stopPropagation();
              setEditing(true);
            }}
          >
            {data.title || "未命名事件"}
          </strong>
        )}
        {(data.hasNote || data.selected || data.openNote) && (
          <button
            className={
              "nodrag nopan tl-note" +
              (!data.hasNote && !data.selected ? " tl-note-empty" : "")
            }
            onClick={(e) => {
              e.stopPropagation();
              if (data.openNote) data.openNote(id);
              else data.inspect(id, "note");
            }}
            title="打开笔记"
          >
            <StickyNote size={15} />
          </button>
        )}
      </div>
    </div>
  );
});
const GroupCard = memo(function GroupCard({ id, data }: NodeProps<CardNode>) {
  return (
    <div
      className="tl-group"
      style={{ "--fill": data.fill } as React.CSSProperties}
    >
      <button
        className="nodrag nopan tl-group-resize left"
        onPointerDown={(e) => data.resize(id, "left", e)}
        aria-label="调整分组开始时间"
      />
      <button
        className="nodrag nopan tl-group-resize top"
        onPointerDown={(e) => data.resize(id, "top", e)}
        aria-label="调整分组上边界"
      />
      <button
        className="nodrag nopan tl-group-resize bottom"
        onPointerDown={(e) => data.resize(id, "bottom", e)}
        aria-label="调整分组下边界"
      />
      <span
        className="tl-group-title"
        title={`${formatTime(data.time, data.zone, true)}${data.end != null ? ` — ${formatTime(data.end, data.zone, true)}` : ""}`}
      >
        {data.title || "未命名分组"} <small>{data.range}</small>
      </span>
      <button
        className="nodrag nopan tl-group-resize right"
        onPointerDown={(e) => data.resize(id, "right", e)}
        aria-label="调整分组结束时间"
      />
    </div>
  );
});
export const canvasNodeTypes = { card: Card, group: GroupCard };
