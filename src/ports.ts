// Coordinates shared by the interactive canvas and exported diagrams.
export const PORTS = [
  "top",
  "top-right",
  "right",
  "bottom-right",
  "bottom",
  "bottom-left",
  "left",
  "top-left",
] as const;
export type Port = (typeof PORTS)[number];
type Box = { x: number; y: number; w: number; h: number };
const positions: Record<Port, [number, number]> = {
  top: [0.5, 0],
  "top-right": [1, 0],
  right: [1, 0.5],
  "bottom-right": [1, 1],
  bottom: [0.5, 1],
  "bottom-left": [0, 1],
  left: [0, 0.5],
  "top-left": [0, 0],
};

export function portPoint(box: Box, kind: string, id: string) {
  const port = PORTS.includes(id as Port) ? (id as Port) : "right";
  let [px, py] = positions[port];
  const diagonal = port.includes("-");
  let dx = px === 0.5 ? 0 : px === 0 ? -1 : 1;
  let dy = py === 0.5 ? 0 : py === 0 ? -1 : 1;
  if (kind === "decision" && diagonal) {
    px = 0.5 + (px - 0.5) / 2;
    py = 0.5 + (py - 0.5) / 2;
    // The outward normal of a diamond edge depends on its aspect ratio.
    dx /= Math.max(box.w, 1);
    dy /= Math.max(box.h, 1);
  }
  const length = Math.hypot(dx, dy);
  return {
    x: box.x + px * box.w,
    y: box.y + py * box.h,
    dx: dx / length,
    dy: dy / length,
  };
}
