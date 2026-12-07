import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true },
  logLevel: "silent",
});
const {
  acceptProjectRoutes,
  deriveRoutes,
  moveRouteSegment,
  pasteManualRouting,
  readProjectRouting,
  resetEdgeRouting,
} = await server.ssrLoadModule("/src/routing.ts");
const { exampleProject } = await server.ssrLoadModule("/src/model.ts");
const { PORTS, portPoint } = await server.ssrLoadModule("/src/ports.ts");
const { crosses } = await server.ssrLoadModule("/src/routing-geometry.ts");

const node = (id, x, y, kind = "event") => ({
  id,
  flow: { x, y },
  time: Date.UTC(2026, 0, 1) + x * 60_000,
  y,
  kind,
  width: 120,
  height: 84,
  title: id,
});
const link = (
  id,
  source,
  target,
  sourceHandle = "right",
  targetHandle = "left",
) => ({
  id,
  source,
  target,
  sourceHandle,
  targetHandle,
  color: "#6d778a",
  style: "step",
});
const shape = (project, id) => deriveRoutes(project, "flow").edges.get(id);
const orthogonal = (points) =>
  points.every(
    (point, i) =>
      !i || point.x === points[i - 1].x || point.y === points[i - 1].y,
  );
const shared = (segment) => segment.members.length > 1;

test("示例的分叉和汇合各有可联动的 T 形主干，手调与刷新保留位置", () => {
  const p = exampleProject();
  const [, branch, other, merge, otherMerge] = p.edges;
  acceptProjectRoutes(p);
  for (const view of ["timeline", "flow"]) {
    const before = deriveRoutes(p, view);
    for (const [a, b] of [
      [branch, other],
      [merge, otherMerge],
    ]) {
      const route = before.edges.get(a.id);
      const stem = route.segments.find((s) => shared(s) && s.axis === "x");
      const trunk = route.segments.find((s) => shared(s) && s.axis === "y");
      assert.deepEqual(
        new Set(stem.members.map((m) => m.edgeId)),
        new Set([a.id, b.id]),
      );
      assert.deepEqual(
        new Set(trunk.members.map((m) => m.edgeId)),
        new Set([a.id, b.id]),
      );
    }

    const route = before.edges.get(branch.id);
    const trunk = route.segments.find((s) => shared(s) && s.axis === "y");
    const preview = deriveRoutes(p, view, undefined, {
      segment: trunk,
      delta: 13,
    });
    assert.equal(p.routing[view].edges[branch.id].mode, "auto");
    assert.equal(p.routing[view].edges[other.id].mode, "auto");
    moveRouteSegment(p, view, { segment: trunk, delta: 13 });
    assert.deepEqual(Object.values(p.routing[view].trunks), [trunk.a.x + 13]);
    for (const edge of [branch, other]) {
      const changed = preview.edges.get(edge.id);
      const original = before.edges.get(edge.id);
      assert.notEqual(changed.path, original.path);
      assert.deepEqual(changed.points[0], original.points[0]);
      assert.deepEqual(changed.points.at(-1), original.points.at(-1));
      assert.ok(orthogonal(changed.points));
    }
    const restored = JSON.parse(JSON.stringify(p));
    restored.routing = readProjectRouting(restored.routing);
    const after = deriveRoutes(restored, view);
    assert.deepEqual(after.edges.get(branch.id), preview.edges.get(branch.id));
    assert.deepEqual(after.edges.get(other.id), preview.edges.get(other.id));
    resetEdgeRouting(p, view, branch.id);
    acceptProjectRoutes(p);
    assert.deepEqual(deriveRoutes(p, view).edges.get(branch.id), route);
    assert.deepEqual(
      deriveRoutes(p, view).edges.get(other.id),
      before.edges.get(other.id),
    );
  }
});

test("同向分支按重合范围拆分操作，长支的尾段和共享部分均可独立移动", () => {
  const p = {
    events: [node("a", 0, 300), node("b", 390, 155), node("c", 400, 25)],
    edges: [link("short", "a", "b"), link("long", "a", "c")],
  };
  acceptProjectRoutes(p);
  const before = shape(p, "long");
  const stem = before.segments.find((s) => s.axis === "y" && shared(s));
  const tail = before.segments.find((s) => s.axis === "y" && !shared(s));
  assert.equal(tail.b.y, stem.a.y);
  const shortBefore = shape(p, "short").path;
  const original = structuredClone(p);
  const three = structuredClone(p);
  three.events.push(node("d", 450, 480));
  three.edges.push(link("opposite", "a", "d"));
  const farSide = shape(three, "opposite").segments.find(
    (s) => s.axis === "y" && s.members.length === 3,
  );
  assert.ok(farSide);
  moveRouteSegment(three, "flow", { segment: farSide, delta: -17 });
  assert.ok(
    shape(three, "long").segments.some(
      (s) => s.axis === "y" && s.a.x === tail.a.x && s.a.y === tail.a.y,
    ),
  );
  moveRouteSegment(p, "flow", { segment: tail, delta: -29 });
  assert.equal(shape(p, "short").path, shortBefore);
  assert.ok(
    shape(p, "long").segments.some(
      (s) => s.axis === "y" && s.a.x === tail.a.x - 29,
    ),
  );
  assert.ok(orthogonal(shape(p, "long").points));

  moveRouteSegment(original, "flow", { segment: stem, delta: 27 });
  assert.notEqual(shape(original, "short").path, shortBefore);
  const changed = shape(original, "long");
  assert.ok(
    changed.segments.some((s) => s.axis === "y" && s.a.x === stem.a.x + 27),
  );
  assert.ok(
    changed.segments.some(
      (s) => s.axis === "y" && s.a.x === tail.a.x && s.a.y === tail.a.y,
    ),
  );
  assert.ok(orthogonal(changed.points));
  assert.equal(Object.keys(original.routing.flow.trunks).length, 1);
});

test("旁路变更不触发布线，障碍移开后保持接受过的绕行", () => {
  const obstacle = node("obstacle", 230, 400);
  const p = {
    events: [node("a", 0, 0), node("b", 560, 0), obstacle],
    edges: [link("line", "a", "b")],
  };
  acceptProjectRoutes(p);
  const initial = shape(p, "line").path;
  for (let i = 0; i < 30; i += 1) {
    obstacle.flow.x += 3;
    obstacle.flow.y += i % 2 ? 10 : -10;
    acceptProjectRoutes(p);
    assert.equal(shape(p, "line").path, initial);
  }

  obstacle.flow.y = -18;
  const detour = shape(p, "line");
  assert.notEqual(detour.path, initial);
  assert.ok(orthogonal(detour.points));
  const rect = {
    ...obstacle.flow,
    width: obstacle.width,
    height: obstacle.height,
  };
  assert.ok(
    detour.points.every(
      (point, i) => !i || !crosses(detour.points[i - 1], point, rect),
    ),
  );
  acceptProjectRoutes(p);
  obstacle.flow.y = 400;
  acceptProjectRoutes(p);
  assert.equal(shape(p, "line").path, detour.path);
  assert.equal(shape(JSON.parse(JSON.stringify(p)), "line").path, detour.path);
});

test("端点拖动或调整尺寸只重连手调路径端部，恢复自动后图形重新避让", () => {
  const obstacle = node("obstacle", 237, 420);
  const a = node("a", 0, 30);
  const p = {
    events: [a, node("b", 547, 180), obstacle],
    edges: [link("line", "a", "b")],
  };
  const initial = shape(p, "line");
  const vertical = initial.segments.find((s) => s.axis === "y");
  moveRouteSegment(p, "flow", { segment: vertical, delta: 40 });
  const manual = shape(p, "line");
  const core = structuredClone(p.routing.flow.edges.line.points);
  const liveResize = new Map([["a", { x: 3, y: 6, width: 170, height: 108 }]]);
  const preview = deriveRoutes(p, "flow", liveResize).edges.get("line");
  assert.notDeepEqual(preview.points[0], manual.points[0]);
  assert.deepEqual(preview.points.at(-1), manual.points.at(-1));
  assert.ok(orthogonal(preview.points));
  assert.ok(
    core.every((p) => preview.points.some((q) => p.x === q.x && p.y === q.y)),
  );
  a.flow.y += 8;
  obstacle.flow.x = vertical.a.x;
  obstacle.flow.y = 60;
  acceptProjectRoutes(p);
  assert.deepEqual(p.routing.flow.edges.line.points, core);
  assert.ok(orthogonal(shape(p, "line").points));
  resetEdgeRouting(p, "flow", "line");
  acceptProjectRoutes(p);
  const rect = {
    ...obstacle.flow,
    width: obstacle.width,
    height: obstacle.height,
  };
  const auto = shape(p, "line");
  assert.equal(p.routing.flow.edges.line.mode, "auto");
  assert.ok(
    auto.points.every(
      (point, i) => !i || !crosses(auto.points[i - 1], point, rect),
    ),
  );
});

test("八端口用于卡片和菱形，三种画法共用同一组端点", () => {
  const a = node("a", 0, 30, "decision");
  const b = node("b", 550, 290);
  for (const [i, source] of PORTS.entries()) {
    const target = PORTS[(i + 4) % PORTS.length];
    const edge = link("line", "a", "b", source, target);
    const p = { events: [a, b], edges: [edge] };
    const start = portPoint(
      { ...a.flow, w: a.width, h: a.height },
      a.kind,
      source,
    );
    const end = portPoint(
      { ...b.flow, w: b.width, h: b.height },
      b.kind,
      target,
    );
    for (const style of ["step", "straight", "smooth"]) {
      edge.style = style;
      const route = shape(p, edge.id);
      assert.deepEqual(route.points[0], { x: start.x, y: start.y });
      assert.deepEqual(route.points.at(-1), { x: end.x, y: end.y });
      if (style === "step") assert.ok(orthogonal(route.points));
      else assert.equal(route.segments.length, 0);
    }
  }
});

test("移动分支的目标端点时沿用共用主干，未移动的支线保留折点", () => {
  const upper = node("upper", 320, 20);
  const p = {
    events: [node("stem", 0, 220), upper, node("lower", 640, 430)],
    edges: [link("upper", "stem", "upper"), link("lower", "stem", "lower")],
  };
  acceptProjectRoutes(p);
  const before = shape(p, "lower");
  upper.flow.x += 215;
  upper.flow.y += 18;
  acceptProjectRoutes(p);
  const after = shape(p, "lower");
  assert.equal(after.path, before.path);
  const sharedX = (route) =>
    route.segments.find((s) => s.axis === "y" && shared(s))?.a.x;
  assert.ok(Number.isFinite(sharedX(after)));
  assert.equal(sharedX(after), sharedX(before));
});

test("近端障碍侵入默认引线时自动缩短引线并绕过，障碍移开后不改折点", () => {
  const obstacle = node("near", 126, -10);
  const p = {
    events: [node("a", 0, 0), node("b", 550, 0), obstacle],
    edges: [link("nearPort", "a", "b")],
  };
  const rect = {
    ...obstacle.flow,
    width: obstacle.width,
    height: obstacle.height,
  };
  acceptProjectRoutes(p);
  const initial = shape(p, "nearPort");
  assert.ok(orthogonal(initial.points));
  assert.ok(
    initial.points.every(
      (point, i) => !i || !crosses(initial.points[i - 1], point, rect),
    ),
  );
  obstacle.flow.x += 40;
  obstacle.flow.y -= 300;
  acceptProjectRoutes(p);
  assert.equal(shape(p, "nearPort").path, initial.path);
});

test("复制手调线按视图平移，共用主干在所选子集里独立于原线", () => {
  const p = exampleProject();
  const [, upper, lower] = p.edges;
  const offsets = { timeline: { x: 0, y: 85 }, flow: { x: 45, y: 75 } };
  for (const view of ["timeline", "flow"]) {
    const segment = deriveRoutes(p, view)
      .edges.get(upper.id)
      .segments.find((s) => s.axis === "y" && shared(s));
    moveRouteSegment(p, view, { segment, delta: 25 });
  }
  const offset = (point, by) => ({ x: point.x + by.x, y: point.y + by.y });

  for (const subset of [[upper, lower], [upper]]) {
    const q = structuredClone(p);
    const selectedIds = new Set(subset.flatMap((e) => [e.source, e.target]));
    const eventIds = new Map([...selectedIds].map((id) => [id, "copy:" + id]));
    const edgeIds = new Map(subset.map((e) => [e.id, "copy:" + e.id]));
    q.events.push(
      ...q.events
        .filter((e) => selectedIds.has(e.id))
        .map((e) => ({
          ...e,
          id: eventIds.get(e.id),
          y: e.y + offsets.timeline.y,
          flow: offset(e.flow, offsets.flow),
        })),
    );
    q.edges.push(
      ...subset.map((e) => ({
        ...e,
        id: edgeIds.get(e.id),
        source: eventIds.get(e.source),
        target: eventIds.get(e.target),
      })),
    );
    pasteManualRouting(q, p.routing, edgeIds, offsets);
    acceptProjectRoutes(q);
    for (const view of ["timeline", "flow"]) {
      assert.equal(Object.keys(q.routing[view].trunks).length, subset.length);
      assert.deepEqual(
        Object.keys(q.routing[view].trunks).filter((id) =>
          id.startsWith('["paste",'),
        ).length,
        subset.length - 1,
      );
      const a = deriveRoutes(p, view).edges;
      const b = deriveRoutes(q, view).edges;
      for (const edge of subset) {
        assert.deepEqual(b.get(edge.id).points, a.get(edge.id).points);
        assert.deepEqual(
          b.get(edgeIds.get(edge.id)).points,
          a.get(edge.id).points.map((point) => offset(point, offsets[view])),
        );
      }
    }
  }
});

test("有布局的项目导入时严格检查对应连线、共享引用及正交几何", () => {
  const p = exampleProject();
  const [, branch] = p.edges;
  const segment = shape(p, branch.id).segments.find(
    (s) => s.axis === "y" && shared(s),
  );
  moveRouteSegment(p, "flow", { segment, delta: 18 });
  acceptProjectRoutes(p);
  const read = (value) => readProjectRouting(value, p.edges);
  assert.equal(read(undefined), undefined);
  assert.deepEqual(read(JSON.parse(JSON.stringify(p.routing))), p.routing);
  const corrupt = (mutate) => {
    const value = structuredClone(p.routing);
    mutate(value.flow);
    assert.throws(() => read(value), /项目布线布局格式或引用无效/);
  };
  corrupt((flow) => {
    const [key] = Object.keys(flow.trunks);
    delete flow.trunks[key];
  });
  corrupt((flow) => {
    flow.edges.missing = flow.edges[branch.id];
  });
  corrupt((flow) => {
    flow.edges[branch.id].binding = "无效端口";
  });
  corrupt((flow) => {
    flow.edges[branch.id].points.unshift({ x: -7, y: -8 });
  });
  corrupt((flow) => {
    flow.edges[branch.id].points[0].x = Infinity;
  });
  corrupt((flow) => {
    flow.trunks.orphan = 10;
  });
  assert.throws(() => read(null), /项目布线布局格式或引用无效/);
});

test.after(() => server.close());
