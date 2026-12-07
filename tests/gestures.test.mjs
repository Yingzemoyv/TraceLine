import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "vite";
import { chromium } from "playwright-core";

const minute = 60_000;
const time = Date.parse("2026-12-03T08:30:00Z"); // 16:30 in Asia/Shanghai

async function setup(t, configure = () => {}) {
  const server = await createServer({
    server: { port: 0, host: "127.0.0.1" },
    logLevel: "silent",
  });
  await server.listen();
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(async () => {
    await browser.close();
    await server.close();
  });
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    acceptDownloads: true,
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  const { exampleProject } = await server.ssrLoadModule("/src/model.ts");
  const p = exampleProject();
  const fixture = { format: "TraceLine", version: 1, project: p };
  p.name = "鼠标交互验收";
  p.events = p.events.slice(0, 3);
  p.events.forEach((e, i) => {
    e.time = time + i * 120 * minute;
    e.y = 180 + i * 150;
    e.flow = { x: 100 + i * 300, y: 200 + i * 150 };
    e.groupId = null;
  });
  p.groups = [];
  p.edges = [];
  configure(p);
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await page.locator(".project-heading h1").waitFor();
  await page.locator('input[accept*="json"]').setInputFiles({
    name: "fixture.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await page.getByText("已恢复为独立项目").waitFor();
  await page
    .getByRole("heading", { name: "鼠标交互验收", exact: true })
    .waitFor();
  await page.locator(".tl-card").first().waitFor({ state: "attached" });
  await page.waitForTimeout(400);
  const card = (id) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const exported = async () => {
    await page
      .getByRole("button", { name: "导入 / 导出", exact: true })
      .click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page
        .getByRole("button", { name: "导出完整项目 JSON", exact: true })
        .click(),
    ]);
    const data = JSON.parse(await readFile(await download.path(), "utf8"));
    return data.project ?? data;
  };
  return { page, p, card, exported };
}

async function drag(page, locator, dx, dy, cancel = false) {
  // Choose an exposed part of a long edge when a foreground card covers its center.
  const hit = await page.waitForFunction(
    (el) => {
      const r = el.getBoundingClientRect();
      for (const fraction of [0.5, 0.22, 0.78, 0.06, 0.94]) {
        const x = r.x + r.width * (r.width >= r.height ? fraction : 0.5);
        const y = r.y + r.height * (r.height > r.width ? fraction : 0.5);
        const target = document.elementFromPoint(x, y);
        if (target === el || el.contains(target)) return { x, y };
      }
      return false;
    },
    await locator.elementHandle(),
  );
  const { x, y } = await hit.jsonValue();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 12 });
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.waitForTimeout(150);
}

async function connect(page, from, to) {
  const a = await from.boundingBox(),
    b = await to.boundingBox();
  assert.ok(a && b, "两端连接点可见");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 18 });
  await page.mouse.up();
  await page.waitForTimeout(100);
}

test("矩形和菱形八个端点均可向内、向外连接", { timeout: 120000 }, async (t) => {
  const { page, p, card, exported } = await setup(t);
  await page.getByRole("button", { name: "流程图", exact: true }).click();
  await page.getByTitle("适应窗口", { exact: true }).click();
  await page.waitForTimeout(400);
  const [rect, diamond] = p.events;
  const sides = [
    "top",
    "top-right",
    "right",
    "bottom-right",
    "bottom",
    "bottom-left",
    "left",
    "top-left",
  ];
  for (const side of sides) {
    await connect(
      page,
      card(rect.id).locator(`.tl-handle[data-handleid="${side}"]`),
      card(diamond.id).locator(`.tl-handle[data-handleid="${side}"]`),
    );
    await connect(
      page,
      card(diamond.id).locator(`.tl-handle[data-handleid="${side}"]`),
      card(rect.id).locator(`.tl-handle[data-handleid="${side}"]`),
    );
  }
  const result = await exported();
  assert.equal(result.edges.length, 16);
  for (const side of sides) {
    assert.ok(
      result.edges.some(
        (e) =>
          e.source === rect.id &&
          e.target === diamond.id &&
          e.sourceHandle === side &&
          e.targetHandle === side,
      ),
    );
    assert.ok(
      result.edges.some(
        (e) =>
          e.source === diamond.id &&
          e.target === rect.id &&
          e.sourceHandle === side &&
          e.targetHandle === side,
      ),
    );
  }
});

test(
  "时间线斜拖、纵拖、撤销和 Esc；流程图位置独立",
  { timeout: 120000 },
  async (t) => {
    const { page, p, card, exported } = await setup(t, (p) => {
      p.groups = [
        {
          id: "clock-reference",
          title: "16:30",
          start: time,
          end: time + 60 * minute,
          y: 700,
          height: 100,
          fill: "#b5c6ee",
        },
      ];
    });
    const id = p.events[0].id;
    const before = p.events[0];
    const node = card(id);
    const initial = await node.boundingBox();
    const reference = await page
      .locator('.react-flow__node[data-id="clock-reference"]')
      .boundingBox();
    assert.ok(reference);
    assert.ok(
      Math.abs(reference.x - initial.x) < 3,
      "16:30 时间坐标位于卡片左沿",
    );
    await drag(page, node.locator(".tl-card"), 90, 60);
    let doc = await exported();
    let event = doc.events.find((e) => e.id === id);
    assert.notEqual(event.time, before.time);
    assert.notEqual(event.y, before.y);
    assert.deepEqual(event.flow, before.flow);
    const moved = { time: event.time, y: event.y };
    await page.getByTitle("撤销", { exact: true }).click();
    doc = await exported();
    event = doc.events.find((e) => e.id === id);
    assert.equal(event.time, before.time);
    assert.equal(event.y, before.y);
    await drag(page, node.locator(".tl-card"), 0, 70);
    doc = await exported();
    event = doc.events.find((e) => e.id === id);
    assert.equal(event.time, before.time);
    assert.notEqual(event.y, before.y);
    const vertical = { time: event.time, y: event.y };
    await drag(page, node.locator(".tl-card"), 80, 35, true);
    doc = await exported();
    event = doc.events.find((e) => e.id === id);
    assert.deepEqual({ time: event.time, y: event.y }, vertical);
    await page.getByRole("button", { name: "流程图", exact: true }).click();
    await page.waitForTimeout(350);
    await drag(page, card(id).locator(".tl-card"), 60, 50);
    doc = await exported();
    event = doc.events.find((e) => e.id === id);
    assert.deepEqual({ time: event.time, y: event.y }, vertical);
    assert.notDeepEqual(event.flow, before.flow);
    assert.notDeepEqual(moved, vertical);
  },
);

test("工具栏三类创建入口等高、可独立聚焦", { timeout: 60000 }, async (t) => {
  const { page } = await setup(t);
  const buttons = page.locator(".workspace-tools > button:nth-child(-n+3)");
  assert.deepEqual((await buttons.allTextContents()).map(t => t.trim()), ["普通事件", "分支", "分组"]);
  const session = await page.context().newCDPSession(page);
  for (const deviceScaleFactor of [1, 1.25, 1.5]) {
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1600,
      height: 1000,
      mobile: false,
      deviceScaleFactor,
    });
    for (const state of ["normal", "hover", "focus"]) {
      if (state === "hover") await buttons.first().hover();
      if (state === "focus") {
        await buttons.first().focus();
        await page.keyboard.press("Tab");
        assert.ok(
          await buttons.nth(1).evaluate((el) => el === document.activeElement),
        );
      }
      const boxes = await buttons.evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return [r.top, r.bottom, r.height];
        }),
      );
      assert.equal(boxes.length, 3);
      assert.deepEqual(boxes[1], boxes[2]);
      assert.deepEqual(boxes[0], boxes[1], deviceScaleFactor + " / " + state);
      assert.equal(boxes[0][2], 33);
    }
  }
});

test("时间线卡片左右边缩放保持对边位置", { timeout: 90000 }, async (t) => {
  const { page, p, card, exported } = await setup(t);
  const id = p.events[0].id;
  const node = card(id);
  await node.locator(".tl-card").click();
  for (const [side, dx] of [
    ["left", -35],
    ["right", 35],
  ]) {
    const before = (await exported()).events.find((e) => e.id === id);
    await drag(
      page,
      node.locator(`.react-flow__resize-control.line.${side}`),
      dx,
      0,
    );
    const after = (await exported()).events.find((e) => e.id === id);
    assert.ok(after.width > before.width, `${side} 缩放改变宽度`);
    if (side === "left") {
      assert.ok(after.time < before.time, "左沿向左时真实时间提前");
      assert.ok(
        Math.abs(
          ((after.time - before.time) / minute) * 1.5 +
            after.width -
            before.width,
        ) < 0.001,
        "左沿缩放保持右边位置",
      );
    } else assert.equal(after.time, before.time, "右沿缩放保持左沿时间");
    await page.getByTitle("撤销", { exact: true }).click();
    const restored = (await exported()).events.find((e) => e.id === id);
    assert.equal(restored.width, before.width, `${side} 一次撤销`);
    assert.equal(restored.time, before.time);
  }
});

test("分组四边缩放可一次撤销，Esc 取消", { timeout: 120000 }, async (t) => {
  const groupId = "gesture-group";
  const { page, exported } = await setup(t, (p) => {
    p.groups = [
      {
        id: groupId,
        title: "验收分组",
        start: time - 60 * minute,
        end: time + 220 * minute,
        y: 100,
        height: 500,
        fill: "#b5c6ee",
      },
    ];
  });
  const group = page.locator(`.react-flow__node[data-id="${groupId}"]`);
  for (const [side, dx, dy, field] of [
    ["left", -40, 0, "start"],
    ["right", 40, 0, "end"],
    ["top", 0, -35, "y"],
    ["bottom", 0, 35, "height"],
  ]) {
    const before = (await exported()).groups.find((g) => g.id === groupId);
    await drag(page, group.locator(`.tl-group-resize.${side}`), dx, dy);
    const changed = (await exported()).groups.find((g) => g.id === groupId);
    assert.notEqual(changed[field], before[field], `${side} 缩放`);
    await page.getByTitle("撤销", { exact: true }).click();
    const restored = (await exported()).groups.find((g) => g.id === groupId);
    assert.deepEqual(restored, before, `${side} 一次撤销`);
    await drag(page, group.locator(`.tl-group-resize.${side}`), dx, dy, true);
    const cancelled = (await exported()).groups.find((g) => g.id === groupId);
    assert.deepEqual(cancelled, before, `${side} Esc 取消`);
  }
});

test(
  "独立锚点可分别拖动时间点和卡片，并经备份恢复",
  { timeout: 120000 },
  async (t) => {
    const { page, p, card, exported } = await setup(t);
    const id = p.events[0].id;
    const node = card(id);
    await node.locator(".tl-card").click({ button: "right" });
    await page.getByRole("menuitemcheckbox", { name: /独立时间锚点/ }).click();
    await node.locator(".tl-card").click();
    const pin = page.locator(`.tl-anchor-pin[data-event-id="${id}"]`);
    await pin.waitFor();
    const before = (await exported()).events.find((e) => e.id === id);
    assert.ok(before.anchor);
    await drag(page, pin, 60, 25);
    const afterPin = (await exported()).events.find((e) => e.id === id);
    assert.notEqual(afterPin.time, before.time);
    assert.deepEqual(afterPin.anchor.cardLeftTime, before.anchor.cardLeftTime);
    assert.equal(afterPin.y, before.y);
    await drag(page, node.locator(".tl-card"), 65, 35);
    const afterCard = (await exported()).events.find((e) => e.id === id);
    assert.equal(afterCard.time, afterPin.time);
    assert.notEqual(
      afterCard.anchor.cardLeftTime,
      afterPin.anchor.cardLeftTime,
    );
    assert.notEqual(afterCard.y, afterPin.y);
    for (const [side, dx] of [
      ["left", -25],
      ["right", 25],
    ]) {
      await node.locator(".tl-card").click();
      await drag(
        page,
        node.locator(`.react-flow__resize-control.line.${side}`),
        dx,
        0,
      );
      assert.equal(
        (await exported()).events.find((e) => e.id === id).time,
        afterCard.time,
        `独立锚点 ${side} 缩放保持真实时间`,
      );
    }
    const saved = await exported();
    const savedEvent = saved.events.find((e) => e.id === id);
    await page.locator('input[accept*="json"]').setInputFiles({
      name: "恢复.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({ format: "TraceLine", version: 1, project: saved }),
      ),
    });
    await page.getByText("已恢复为独立项目").waitFor();
    const restored = (await exported()).events.find((e) => e.id === id);
    assert.equal(restored.time, afterCard.time);
    assert.equal(restored.y, savedEvent.y);
    assert.deepEqual(restored.anchor, savedEvent.anchor);
    await card(id).locator(".tl-card").click({ button: "right" });
    await page.getByRole("menuitemcheckbox", { name: /独立时间锚点/ }).click();
    assert.equal(
      (await exported()).events.find((e) => e.id === id).anchor,
      undefined,
    );
    await card(id).locator(".tl-card").click({ button: "right" });
    await page
      .getByRole("button", { name: "编辑文字与属性", exact: true })
      .click();
    const check = page.getByRole("checkbox", { name: "独立时间锚点" });
    await check.check();
    assert.ok((await exported()).events.find((e) => e.id === id).anchor);
    await check.uncheck();
    assert.equal(
      (await exported()).events.find((e) => e.id === id).anchor,
      undefined,
    );
  },
);

test("多选卡片一起移动并且可一次撤销", { timeout: 90000 }, async (t) => {
  const { page, p, card, exported } = await setup(t);
  const [a, b] = p.events;
  await card(a.id).locator(".tl-card").click();
  await card(b.id)
    .locator(".tl-card")
    .click({ modifiers: ["Shift"] });
  await drag(page, card(a.id).locator(".tl-card"), 70, 45);
  const moved = await exported();
  for (const item of [a, b]) {
    const e = moved.events.find((e) => e.id === item.id);
    assert.notEqual(e.time, item.time);
    assert.notEqual(e.y, item.y);
  }
  await page.getByTitle("撤销", { exact: true }).click();
  const undone = await exported();
  for (const item of [a, b]) {
    const e = undone.events.find((e) => e.id === item.id);
    assert.equal(e.time, item.time);
    assert.equal(e.y, item.y);
  }
});

test(
  "按卡片中心收纳和脱组，拖组同步成员并可撤销",
  { timeout: 120000 },
  async (t) => {
    const groupId = "gesture-group";
    const { page, p, card, exported } = await setup(t, (p) => {
      p.groups = [
        {
          id: groupId,
          title: "验收分组",
          start: time + 60 * minute,
          end: time + 220 * minute,
          y: 90,
          height: 320,
          fill: "#b5c6ee",
        },
      ];
    });
    const id = p.events[0].id;
    const group = page.locator(`.react-flow__node[data-id="${groupId}"]`);
    const cardNode = card(id).locator(".tl-card");
    let cb = await cardNode.boundingBox(),
      gb = await group.boundingBox();
    await drag(
      page,
      cardNode,
      gb.x + 8 - (cb.x + cb.width / 2),
      gb.y + gb.height / 2 - (cb.y + cb.height / 2),
    );
    let doc = await exported();
    assert.equal(
      doc.events.find((e) => e.id === id).groupId,
      groupId,
      "中心进入后收纳",
    );
    const beforeGroup = doc.groups.find((g) => g.id === groupId);
    const beforeMember = doc.events.find((e) => e.id === id);
    await drag(page, group.locator(".tl-group span"), 45, 35);
    doc = await exported();
    const movedGroup = doc.groups.find((g) => g.id === groupId);
    const movedMember = doc.events.find((e) => e.id === id);
    assert.notEqual(movedGroup.start, beforeGroup.start);
    assert.equal(
      movedMember.time - beforeMember.time,
      movedGroup.start - beforeGroup.start,
    );
    assert.ok(
      Math.abs(
        movedMember.y - beforeMember.y - (movedGroup.y - beforeGroup.y),
      ) < 0.1,
    );
    await page.getByTitle("撤销", { exact: true }).click();
    doc = await exported();
    assert.deepEqual(
      doc.groups.find((g) => g.id === groupId),
      beforeGroup,
    );
    assert.deepEqual(
      doc.events.find((e) => e.id === id),
      beforeMember,
    );
    cb = await cardNode.boundingBox();
    gb = await group.boundingBox();
    await drag(
      page,
      cardNode,
      0,
      gb.y + gb.height + 35 - (cb.y + cb.height / 2),
    );
    doc = await exported();
    assert.equal(
      doc.events.find((e) => e.id === id).groupId,
      null,
      "中心离开后脱组",
    );
    await page.getByTitle("撤销", { exact: true }).click();
    assert.equal(
      (await exported()).events.find((e) => e.id === id).groupId,
      groupId,
    );
  },
);

test(
  "分组缩小时保留成员边界，拖组同步独立时间锚点",
  { timeout: 120000 },
  async (t) => {
    const groupId = "anchor-group";
    const { page, p, exported } = await setup(t, (p) => {
      p.events[0].groupId = groupId;
      p.events[0].anchor = { cardLeftTime: time, y: 220 };
      p.groups = [
        {
          id: groupId,
          title: "含成员分组",
          start: time - 120 * minute,
          end: time + 240 * minute,
          y: 80,
          height: 400,
          fill: "#b5c6ee",
        },
      ];
    });
    const group = page.locator(`.react-flow__node[data-id="${groupId}"]`);
    const id = p.events[0].id;
    for (const [side, dx, dy] of [
      ["left", 180, 0],
      ["right", -180, 0],
      ["top", 0, 160],
      ["bottom", 0, -160],
    ]) {
      const before = await exported();
      await drag(page, group.locator(`.tl-group-resize.${side}`), dx, dy);
      const doc = await exported();
      const g = doc.groups.find((g) => g.id === groupId),
        e = doc.events.find((e) => e.id === id);
      const node = await page
        .locator(`.react-flow__node[data-id="${id}"]`)
        .boundingBox();
      const bounds = await group.boundingBox();
      assert.ok(
        bounds.x <= node.x + 1 &&
          bounds.x + bounds.width >= node.x + node.width - 1,
        `${side} 保留成员水平可见边界`,
      );
      assert.ok(
        bounds.y <= node.y + 1 &&
          bounds.y + bounds.height >= node.y + node.height - 1,
        `${side} 保留成员垂直可见边界`,
      );
      assert.equal(e.groupId, groupId);
      assert.ok(g);
      assert.notDeepEqual(
        g,
        before.groups.find((g) => g.id === groupId),
        `${side} 缩放实际生效`,
      );
      await page.getByTitle("撤销", { exact: true }).click();
      const undone = await exported();
      assert.deepEqual(
        undone.groups.find((g) => g.id === groupId),
        before.groups.find((g) => g.id === groupId),
      );
    }
    const before = await exported();
    await drag(page, group.locator(".tl-group span"), 55, 40);
    const after = await exported();
    const a = before.events.find((e) => e.id === id),
      b = after.events.find((e) => e.id === id);
    const g0 = before.groups.find((g) => g.id === groupId),
      g1 = after.groups.find((g) => g.id === groupId);
    assert.notEqual(b.time, a.time, JSON.stringify({ a, b, g0, g1 }));
    assert.equal(b.time - a.time, g1.start - g0.start);
    assert.equal(
      b.anchor.cardLeftTime - a.anchor.cardLeftTime,
      b.time - a.time,
    );
    assert.ok(Math.abs(b.anchor.y - a.anchor.y - (b.y - a.y)) < 0.1);
    await page.getByTitle("撤销", { exact: true }).click();
    assert.deepEqual(
      (await exported()).events.find((e) => e.id === id),
      a,
    );
  },
);

test(
  "16:30 锚点与 18:00 卡片分离，圆点在卡内仍可拖回",
  { timeout: 60000 },
  async (t) => {
    const { page, p, card, exported } = await setup(t);
    const item = p.events[0];
    const el = card(item.id).locator(".tl-card");
    await el.click();
    await page.getByRole("checkbox", { name: "独立时间锚点" }).check();
    const pin = page.locator(".tl-anchor-pin");
    const original = await pin.boundingBox();
    const cardBox = await el.boundingBox();
    const zoom = cardBox.width / item.width;
    await drag(page, el, 90 * 1.5 * zoom, 0);
    const moved = (await exported()).events.find((e) => e.id === item.id);
    assert.equal(moved.time, time);
    assert.equal(moved.anchor.cardLeftTime, time + 90 * minute);
    await card(p.events[1].id).locator(".tl-card").click();
    assert.equal(await pin.count(), 0);
    await el.click();
    const pinned = await pin.boundingBox();
    assert.ok(Math.abs(pinned.x - original.x) < 1);
    const pos = await el.boundingBox();
    const dx = pos.x + pos.width / 2 - pinned.x - pinned.width / 2;
    const dy = pos.y + pos.height / 2 - pinned.y - pinned.height / 2;
    await drag(page, pin, dx, dy);
    const inside = await pin.boundingBox();
    assert.ok(inside.x > pos.x && inside.x < pos.x + pos.width);
    await drag(page, pin, -dx, -dy);
    const doc = (await exported()).events.find((e) => e.id === item.id);
    assert.equal(doc.time, time);
    await page.getByRole("checkbox", { name: "独立时间锚点" }).uncheck();
    const closed = (await exported()).events.find((e) => e.id === item.id);
    assert.equal(closed.anchor, undefined);
    const final = await el.boundingBox();
    assert.ok(Math.abs(final.x - cardBox.x) < 1);
    await page.getByTitle("撤销", { exact: true }).click();
    await page.getByText("本地已保存", { exact: true }).waitFor();
    await page.reload();
    await page
      .getByRole("heading", { name: "鼠标交互验收", exact: true })
      .waitFor();
    const restored = (await exported()).events.find((e) => e.id === item.id);
    assert.deepEqual(restored, doc);
  },
);

test(
  "贴右边入组、跨组、取消和一次撤销恢复原分组",
  { timeout: 60000 },
  async (t) => {
    const { p, page, card, exported } = await setup(t, (project) => {
      project.events = project.events.slice(0, 1);
      project.groups = [0, 1].map((i) => ({
        id: "stage" + i,
        title: "阶段" + i,
        start: time + (60 + i * 185) * minute,
        end: time + (190 + i * 185) * minute,
        y: 120,
        height: 220,
        fill: "#b5c6ee",
      }));
    });
    const item = p.events[0],
      el = card(item.id).locator(".tl-card");
    const dropAtRight = async (id, cancel = false) => {
      const box = await el.boundingBox(),
        group = await card(id).boundingBox();
      const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const to = {
        x: group.x + group.width - 8,
        y: group.y + group.height / 2,
      };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 12 });
      await page.waitForFunction(
        (id) => document.querySelector(".tl-group-target")?.dataset.id === id,
        id,
      );
      if (cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
    };
    await dropAtRight("stage0");
    const joined = await exported();
    assert.equal(joined.events[0].groupId, "stage0");
    assert.equal(joined.groups[0].start, p.groups[0].start);
    assert.ok(joined.groups[0].end > p.groups[0].end);
    await dropAtRight("stage1", true);
    assert.deepEqual((await exported()).groups, joined.groups);
    assert.deepEqual((await exported()).events, joined.events);
    await dropAtRight("stage1");
    const crossed = await exported();
    assert.equal(crossed.events[0].groupId, "stage1");
    assert.ok(crossed.groups[1].end > joined.groups[1].end);
    await page.getByTitle("撤销", { exact: true }).click();
    const restored = await exported();
    assert.deepEqual(restored.groups, joined.groups);
    assert.deepEqual(restored.events, joined.events);
  },
);
