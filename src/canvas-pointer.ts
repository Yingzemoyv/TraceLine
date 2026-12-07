/** A canvas gesture previews freely and has one commit or cancellation. */
export function trackPointer(
  start: React.PointerEvent,
  move: (event: PointerEvent) => void,
  finish: (commit: boolean) => void,
) {
  start.preventDefault();
  start.stopPropagation();
  const pointerId = start.pointerId;
  let active = true;
  function end(commit: boolean) {
    if (!active) return;
    active = false;
    window.removeEventListener("pointermove", update);
    window.removeEventListener("pointerup", release);
    window.removeEventListener("pointercancel", interrupted);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("keydown", key, true);
    finish(commit);
  }
  function update(e: PointerEvent) {
    if (e.pointerId === pointerId) move(e);
  }
  function release(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    move(e);
    end(true);
  }
  function interrupted(e: PointerEvent) {
    if (e.pointerId === pointerId) end(false);
  }
  function cancel() {
    end(false);
  }
  function key(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    cancel();
  }
  window.addEventListener("pointermove", update);
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", interrupted);
  window.addEventListener("blur", cancel);
  window.addEventListener("keydown", key, true);
  return cancel;
}
