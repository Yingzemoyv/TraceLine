export type NoteRect = { x: number; y: number; w: number; h: number };
export const NOTE_WIDTH = 260;
export const NOTE_HEIGHT = 220;
export function defaultNotePosition(card: NoteRect) {
  return { x: card.x + card.w + 16, y: card.y };
}
export function noteTether(card: NoteRect, note: NoteRect, zoom: number) {
  const dx = Math.max(
    card.x - (note.x + note.w),
    note.x - (card.x + card.w),
    0,
  );
  const dy = Math.max(
    card.y - (note.y + note.h),
    note.y - (card.y + card.h),
    0,
  );
  if (Math.hypot(dx, dy) * zoom <= 24) return null;
  const cx = card.x + card.w / 2,
    cy = card.y + card.h / 2;
  const nx = note.x + note.w / 2,
    ny = note.y + note.h / 2;
  const vx = cx - nx,
    vy = cy - ny;
  const scale = Math.min(
    vx ? note.w / 2 / Math.abs(vx) : Infinity,
    vy ? note.h / 2 / Math.abs(vy) : Infinity,
  );
  return { x1: nx + vx * scale, y1: ny + vy * scale, x2: cx, y2: cy };
}
