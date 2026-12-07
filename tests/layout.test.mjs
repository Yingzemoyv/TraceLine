import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true },
  logLevel: "silent",
});
const {
  cardRect,
  groupRect,
  groupAt,
  fitGroups,
  toggleAnchor,
  applyMove,
  clampGroupRect,
  resizeGroup,
  resizeCardLayout,
} = await server.ssrLoadModule("/src/layout.ts");
const { toX, toTime, MINUTE } = await server.ssrLoadModule("/src/time.ts");
const t = Date.UTC(2026, 0, 1);
const event = (id, groupId = null) => ({
  id,
  title: "很长的标题".repeat(20),
  kind: "event",
  time: t + 20 * MINUTE,
  y: 40,
  width: 100,
  height: 72,
  flow: { x: 0, y: 0 },
  groupId,
});
const group = (id, start = t, end = t + 200 * MINUTE, y = 0, height = 800) => ({
  id,
  start,
  end,
  y,
  height,
});

test("左沿时间、可见高度与锚点的独立和整组位移", () => {
  const e = event("e", "g"),
    g = group("g"),
    p = { events: [e], groups: [g] };
  const r = cardRect(e);
  assert.equal(r.x, toX(e.time));
  assert.ok(r.height > e.height);
  toggleAnchor(p, e.id);
  assert.equal(e.anchor.y, e.y + r.height / 2);
  const before = structuredClone(e);
  applyMove(p, ["e", "e"], 15, 10, "timeline");
  assert.equal(e.time, before.time);
  assert.equal(e.anchor.y, before.anchor.y);
  assert.equal(e.anchor.cardLeftTime, before.time + 10 * MINUTE);
  assert.equal(e.y, before.y + 10);
  const moved = structuredClone(e);
  applyMove(p, ["g", "e", "g"], 15, 10, "timeline");
  assert.equal(e.time, moved.time + 10 * MINUTE);
  assert.equal(e.anchor.cardLeftTime, moved.anchor.cardLeftTime + 10 * MINUTE);
  assert.equal(e.anchor.y, moved.anchor.y + 10);
  assert.equal(e.y, moved.y + 10);
  toggleAnchor(p, e.id);
  assert.equal(e.anchor, undefined);
  assert.ok(groupRect(g).x <= cardRect(e).x);
});

test("重叠组命中优先级、四边约束和自动扩展", () => {
  const big = group("big"),
    small1 = group("small1", t, t + 100 * MINUTE, 0, 200),
    small2 = { ...small1, id: "small2" };
  const rect = { x: 30, y: 30, width: 20, height: 20 };
  assert.equal(groupAt([big, small1, small2], rect, "big"), "big");
  assert.equal(groupAt([big, small1, small2], rect), "small2");
  const e = event("e", "big");
  e.title = "卡";
  const p = { events: [e], groups: [big] },
    card = cardRect(e),
    old = groupRect(big);
  for (const proposed of [
    { ...old, x: card.x + 10, width: old.width - card.x - 10 },
    { ...old, width: card.x + card.width - 10 },
    { ...old, y: card.y + 10, height: old.height - card.y - 10 },
    { ...old, height: card.y + card.height - 10 },
  ]) {
    const r = clampGroupRect(big, p.events, proposed);
    assert.ok(
      r.x <= card.x &&
        r.y <= card.y &&
        r.x + r.width >= card.x + card.width &&
        r.y + r.height >= card.y + card.height,
    );
  }
  resizeGroup(p, "big", { x: 0, y: 0, width: 1, height: 1 });
  assert.ok(groupRect(big).x + groupRect(big).width >= card.x + card.width);
  e.anchor = { cardLeftTime: toTime(500), y: 20 };
  e.y = 1000;
  fitGroups(p);
  const r = groupRect(big),
    c = cardRect(e);
  assert.ok(r.x + r.width >= c.x + c.width && r.y + r.height >= c.y + c.height);
});

test("批量移动重判基于冻结候选组且 flow 不改变时间线", () => {
  const g = group("g", t, t + 100 * MINUTE, 0, 200);
  const a = event("a"),
    b = event("b");
  a.title = b.title = "卡";
  const p = { events: [a, b], groups: [g] },
    frozen = structuredClone(p.groups);
  applyMove(p, ["a", "b"], 0, 0, "timeline", frozen);
  assert.equal(a.groupId, "g");
  assert.equal(b.groupId, "g");
  const before = structuredClone(a);
  applyMove(p, ["a"], 9, 7, "flow");
  assert.equal(a.time, before.time);
  assert.equal(a.y, before.y);
  assert.deepEqual(a.flow, { x: 9, y: 7 });
});

test("导入兼容无锚点旧项目并拒绝无效锚点", async () => {
  const { newProject, newEvent } = await server.ssrLoadModule("/src/model.ts");
  const { importProject } = await server.ssrLoadModule("/src/storage.ts");
  const p = newProject("兼容");
  p.events.push(newEvent("event", t, 0, { x: 0, y: 0 }));
  const load = () =>
    importProject(new File([JSON.stringify(p)], "project.json"));
  assert.equal((await load()).events[0].anchor, undefined);
  p.events[0].anchor = { cardLeftTime: t, y: 10 };
  assert.deepEqual((await load()).events[0].anchor, p.events[0].anchor);
  p.events[0].anchor = { cardLeftTime: "invalid", y: 10 };
  await assert.rejects(load(), /格式或引用无效/);
  p.events[0].anchor = null;
  await assert.rejects(load(), /格式或引用无效/);
});

test("单时间组仅纵向变化保留单时间，拖动不修正无关旧组", () => {
  const g = group("single", t, null, 0, 80),
    e = event("member", "single");
  e.title = "卡";
  e.y = 60;
  const p = { events: [e], groups: [g] };
  fitGroups(p, ["single"]);
  assert.equal(g.end, null);
  const r = groupRect(g);
  resizeGroup(p, "single", { ...r, height: r.height + 20 });
  assert.equal(g.end, null);
  resizeGroup(p, "single", { ...groupRect(g), width: groupRect(g).width + 20 });
  assert.notEqual(g.end, null);

  const untouched = group("old", t + 1000 * MINUTE, t + 1050 * MINUTE, 0, 20);
  const unrelated = event("other", "old");
  unrelated.y = 300;
  const moved = event("move");
  moved.title = "卡";
  const project = { events: [unrelated, moved], groups: [untouched] };
  const previous = structuredClone(untouched);
  applyMove(project, ["move"], 0, 20, "timeline");
  assert.deepEqual(untouched, previous);
});

test("拖走分组后，外部卡片落在旧组原址不会被收纳", () => {
  const g = group("g", t, t + 100 * MINUTE, 0, 120),
    e = event("e");
  e.title = "卡";
  e.time = t + 130 * MINUTE;
  e.y = 5;
  const p = { events: [e], groups: [g] },
    original = groupRect(g);
  applyMove(p, ["e", "g"], -150, 0, "timeline");
  assert.equal(e.groupId, null);
  assert.equal(groupRect(g).width, original.width);
});

test("左侧缩至最小宽度保持对边，单边扩组保留另一时刻", () => {
  const e = event("n");
  e.title = "卡";
  e.width = 155;
  const box = cardRect(e);
  resizeCardLayout(e, { ...box, x: box.x + 55, width: 100 }, "timeline");
  assert.ok(e.width >= 100);
  assert.equal(cardRect(e).x + e.width, box.x + 155);
  const g = group("g", t + 19000, t + 90 * MINUTE + 45000);
  const start = g.start;
  const r = groupRect(g);
  resizeGroup({ events: [], groups: [g] }, "g", { ...r, width: r.width + 2.5 });
  assert.equal(g.start, start);
  assert.equal(g.end % MINUTE, 0);
});
test.after(async () => {
  await server.close();
});
