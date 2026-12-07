import { useEffect, useRef, useState } from "react";
import { ViewportPortal } from "@xyflow/react";
import Markdown from "react-markdown";
import { X } from "lucide-react";
import type { EventItem } from "./model";
import { trackPointer } from "./canvas-pointer";
import {
  NOTE_WIDTH,
  NOTE_HEIGHT,
  defaultNotePosition,
  noteTether,
  type NoteRect,
} from "./notes";
import "./notes.css";

type NoteView = "timeline" | "flow";
type Layout = { open: boolean; x: number; y: number };
type NoteEvent = EventItem & {
  notesLayout?: Partial<Record<NoteView, Layout>>;
};
type Props = {
  events: NoteEvent[];
  rects: Record<string, NoteRect>;
  view: NoteView;
  zoom: number;
  updateEvent: (id: string, patch: Partial<NoteEvent>) => void;
};
function Note({
  event,
  rect,
  view,
  zoom,
  updateEvent,
}: {
  event: NoteEvent;
  rect: NoteRect;
  view: NoteView;
  zoom: number;
  updateEvent: Props["updateEvent"];
}) {
  const layout = event.notesLayout?.[view]!;
  const [position, setPosition] = useState({ x: layout.x, y: layout.y });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(event.note);
  const dragging = useRef(false);
  const cleanup = useRef<(() => void) | null>(null);
  const keyboard = useRef<{
    origin: { x: number; y: number };
    current: { x: number; y: number };
    keys: Set<string>;
  } | null>(null);
  const cancelledEdit = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    if (!dragging.current) setPosition({ x: layout.x, y: layout.y });
  }, [layout.x, layout.y]);
  useEffect(() => {
    if (!editing) setDraft(event.note);
  }, [event.note, editing]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cleanup.current?.();
      keyboard.current = null;
    };
  }, []);
  const saveLayout = (next: Layout) =>
    updateEvent(event.id, {
      notesLayout: { ...event.notesLayout, [view]: next },
    });
  const begin = (e: React.PointerEvent) => {
    if (
      e.button !== 0 ||
      cleanup.current ||
      keyboard.current ||
      (e.target as HTMLElement).closest("button")
    )
      return;
    const start = { x: e.clientX, y: e.clientY },
      origin = { ...position };
    let current = origin;
    dragging.current = true;
    cleanup.current = trackPointer(
      e,
      (ev) => {
        current = {
          x: origin.x + (ev.clientX - start.x) / zoom,
          y: origin.y + (ev.clientY - start.y) / zoom,
        };
        setPosition(current);
      },
      (commit) => {
        dragging.current = false;
        cleanup.current = null;
        if (!mounted.current) return;
        if (!commit) setPosition(origin);
        else if (current.x !== origin.x || current.y !== origin.y)
          saveLayout({ open: true, ...current });
      },
    );
  };
  const finishKeyboard = (commit: boolean) => {
    const gesture = keyboard.current;
    if (!gesture) return;
    keyboard.current = null;
    dragging.current = false;
    if (!commit) setPosition(gesture.origin);
    else if (
      gesture.current.x !== gesture.origin.x ||
      gesture.current.y !== gesture.origin.y
    )
      saveLayout({ open: true, ...gesture.current });
  };
  const wire = noteTether(
    rect,
    { ...position, w: NOTE_WIDTH, h: NOTE_HEIGHT },
    zoom,
  );
  return (
    <>
      {wire && (
        <svg className="tl-note-wire" aria-hidden="true">
          <line
            {...wire}
            stroke="#a88639"
            strokeDasharray="5 5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      <section
        className="tl-sticky nodrag nopan"
        aria-label={event.title + "的便笺"}
        style={{
          left: position.x,
          top: position.y,
          width: NOTE_WIDTH,
          height: NOTE_HEIGHT,
        }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div
          className="tl-sticky-head"
          role="group"
          tabIndex={0}
          aria-label="移动便笺，可使用方向键"
          onPointerDown={begin}
          onKeyDown={(e) => {
            const offsets: Record<string, [number, number]> = {
              ArrowLeft: [-10, 0],
              ArrowRight: [10, 0],
              ArrowUp: [0, -10],
              ArrowDown: [0, 10],
            };
            if (
              e.target === e.currentTarget &&
              e.key === "Escape" &&
              keyboard.current
            ) {
              e.preventDefault();
              e.stopPropagation();
              finishKeyboard(false);
              return;
            }
            const offset = offsets[e.key];
            if (e.target !== e.currentTarget || !offset || cleanup.current)
              return;
            e.preventDefault();
            e.stopPropagation();
            const gesture = keyboard.current ?? {
              origin: { ...position },
              current: { ...position },
              keys: new Set<string>(),
            };
            keyboard.current = gesture;
            dragging.current = true;
            gesture.keys.add(e.key);
            gesture.current = {
              x: gesture.current.x + offset[0] / zoom,
              y: gesture.current.y + offset[1] / zoom,
            };
            setPosition(gesture.current);
          }}
          onKeyUp={(e) => {
            if (
              e.target !== e.currentTarget ||
              !keyboard.current?.keys.has(e.key)
            )
              return;
            e.preventDefault();
            e.stopPropagation();
            keyboard.current.keys.delete(e.key);
            if (!keyboard.current.keys.size) finishKeyboard(true);
          }}
          onBlur={(e) => {
            if (e.target === e.currentTarget) finishKeyboard(true);
          }}
          title="拖动便笺"
        >
          <strong>{event.title}</strong>
          <button
            type="button"
            aria-label="关闭便笺"
            onClick={() => saveLayout({ ...layout, ...position, open: false })}
          >
            <X size={15} />
          </button>
        </div>
        <div className="tl-sticky-body">
          {editing ? (
            <textarea
              autoFocus
              aria-label="便笺内容"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={(e) => {
                setEditing(false);
                if (
                  !cancelledEdit.current &&
                  e.currentTarget.value !== event.note
                )
                  updateEvent(event.id, { note: e.currentTarget.value });
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  cancelledEdit.current = true;
                  setDraft(event.note);
                  setEditing(false);
                }
              }}
            />
          ) : (
            <div
              className="tl-sticky-content"
              onDoubleClick={() => {
                cancelledEdit.current = false;
                setEditing(true);
              }}
            >
              <Markdown>{event.note || "暂无备注"}</Markdown>
            </div>
          )}
          {event.attachments.map((a) => (
            <a
              key={a.id}
              download={a.name}
              href={"data:application/octet-stream;base64," + a.data}
            >
              {a.name}
            </a>
          ))}
        </div>
        {!editing && (
          <button
            type="button"
            className="tl-sticky-edit"
            onClick={() => {
              cancelledEdit.current = false;
              setEditing(true);
            }}
          >
            编辑
          </button>
        )}
      </section>
    </>
  );
}
export default function StickyNotes({
  events,
  rects,
  view,
  zoom,
  updateEvent,
}: Props) {
  return (
    <ViewportPortal>
      {events.map((event) =>
        event.notesLayout?.[view]?.open && rects[event.id] ? (
          <Note
            key={event.id}
            event={event}
            rect={rects[event.id]}
            view={view}
            zoom={zoom}
            updateEvent={updateEvent}
          />
        ) : null,
      )}
    </ViewportPortal>
  );
}
export { defaultNotePosition };
