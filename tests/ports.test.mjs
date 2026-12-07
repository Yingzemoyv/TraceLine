import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";

test("eight contour ports and anchored timeline export", async () => {
  const server = await createServer({
    server: { port: 0, host: "127.0.0.1" },
    logLevel: "silent",
  });
  await server.listen();
  const browser = await chromium.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
    const result = await page.evaluate(async () => {
      const { PORTS, portPoint } = await import("/src/ports.ts");
      const { projectSvg } = await import("/src/export.ts");
      const box = { x: 10, y: 20, w: 200, h: 100 };
      const ports = Object.fromEntries(
        ["event", "decision"].map((kind) => [
          kind,
          PORTS.map((id) => portPoint(box, kind, id)),
        ]),
      );
      const base = {
        kind: "event",
        time: 3600000,
        y: 80,
        width: 100,
        height: 60,
        flow: { x: 0, y: 0 },
        fill: "#fff",
        border: "#000",
        ink: "#000",
        title: "A",
        tags: [],
        attachments: [],
        milestone: false,
        groupId: null,
        description: "",
        note: "",
      };
      const p = {
        name: "test",
        description: "",
        zone: "UTC",
        events: [
          { ...base, id: "a", anchor: { cardLeftTime: -3600000, y: 400 } },
          { ...base, id: "b", time: 7200000, flow: { x: 300, y: 0 } },
        ],
        groups: [
          {
            id: "g",
            title: "G",
            start: 0,
            end: 10800000,
            y: 0,
            height: 50,
            fill: "#eee",
          },
        ],
        edges: [
          {
            id: "e",
            source: "a",
            target: "b",
            sourceHandle: "top-right",
            targetHandle: "left",
            style: "straight",
            label: "",
            color: "#000",
          },
        ],
      };
      return {
        ports,
        svg: projectSvg(p, "timeline"),
        flow: projectSvg(p, "flow"),
        paths: ["straight", "smooth", "step"].map((style) => {
          p.edges[0].style = style;
          return projectSvg(p, "flow").match(/data-edge-id="e" d="([^"]+)/)[1];
        }),
      };
    });
    assert.deepEqual(
      result.ports.event.map(({ x, y }) => [x, y]),
      [
        [110, 20],
        [210, 20],
        [210, 70],
        [210, 120],
        [110, 120],
        [10, 120],
        [10, 70],
        [10, 20],
      ],
    );
    assert.deepEqual(
      result.ports.decision.map(({ x, y }) => [x, y]),
      [
        [110, 20],
        [160, 45],
        [210, 70],
        [160, 95],
        [110, 120],
        [60, 95],
        [10, 70],
        [60, 45],
      ],
    );
    for (const shape of Object.values(result.ports))
      for (const point of shape)
        assert.ok(Math.abs(Math.hypot(point.dx, point.dy) - 1) < 1e-10);
    const first = result.svg.match(
      /<rect x="([^"]+)" y="([^"]+)" width="100" height="[^"]+" rx="0" data-event-id="a"/,
    );
    const second = result.svg.match(
      /<rect x="([^"]+)" y="([^"]+)" width="100" height="[^"]+" rx="0" data-event-id="b"/,
    );
    const group = result.svg.match(/<rect data-group-id="g" x="([^"]+)"/);
    assert.ok(first && second && group);
    // Time positions use the editor's 1.5 pixels per minute world scale.
    assert.ok(Math.abs(Number(second[1]) - Number(first[1]) - 270) < 1e-9);
    assert.ok(Math.abs(Number(group[1]) - Number(first[1]) - 90) < 1e-9);
    assert.equal(first[2], second[2]); // anchor.y must not move the card
    const edge = result.flow.match(
      /data-edge-id="e" d="M\s*([-\d.]+) ([-\d.]+) L\s*([-\d.]+) ([-\d.]+)/,
    );
    const card = result.flow.match(
      /<rect x="([\d.]+)" y="([\d.]+)" width="100" height="([\d.]+)" rx="0" data-event-id="a"/,
    );
    assert.ok(edge && card);
    assert.equal(Number(edge[1]), Number(card[1]) + 100);
    assert.equal(Number(edge[2]), Number(card[2]));
    assert.equal(Number(edge[3]), Number(card[1]) + 300);
    assert.equal(Number(edge[4]), Number(card[2]) + Number(card[3]) / 2);
    assert.match(result.flow, /refX="10"/);
    assert.match(result.paths[0], /^M\s*[-\d.]+ [-\d.]+ L\s*[-\d.]+ [-\d.]+$/);
    assert.match(result.paths[1], / C/);
    assert.match(result.paths[2], / L/);
  } finally {
    await browser.close();
    await server.close();
  }
});
