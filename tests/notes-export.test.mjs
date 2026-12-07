import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";

test(
  "导出保留路由、标记、便笺、缩放阈值和边界",
  { timeout: 90000 },
  async () => {
    const server = await createServer({
      server: { port: 0, host: "127.0.0.1" },
      logLevel: "silent",
    });
    await server.listen();
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 1400, height: 1000 },
        acceptDownloads: true,
      });
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
      const result = await page.evaluate(async () => {
        const { exampleProject } = await import("/src/model.ts");
        const { deriveRoutes, moveRouteSegment, acceptProjectRoutes } =
          await import("/src/routing.ts");
        const { projectSvg, projectMarkdown } = await import("/src/export.ts");
        const p = exampleProject();
        p.events = p.events.slice(0, 3);
        p.events[0].flow = { x: 0, y: 0 };
        p.events[1].flow = { x: 400, y: 0 };
        p.events[2].flow = { x: 800, y: 300 };
        p.edges = p.edges.slice(0, 2);
        p.events[0].milestone = true;
        p.events[0].note = "**首行**\n第二行";
        p.events[0].notesLayout = { flow: { open: true, x: -360, y: -260 } };
        p.events[1].notesLayout = { flow: { open: false, x: 1200, y: 600 } };
        acceptProjectRoutes(p);
        const initial = deriveRoutes(p, "flow");
        const segment = initial.edges
          .get(p.edges[0].id)
          .segments.find((s) => s.members.length);
        if (!segment) throw new Error("缺少可调整线段");
        moveRouteSegment(p, "flow", { segment, delta: 90 });
        if (p.routing.flow.edges[p.edges[0].id].mode !== "manual")
          throw new Error("手调路由未保存");
        const expected = deriveRoutes(p, "flow").edges.get(p.edges[0].id).path;
        const svg = projectSvg(p, "flow", 1);
        const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
        const group = doc.querySelector("[data-note-id]").parentNode;
        const transform = group
          .getAttribute("transform")
          .match(/translate\(([-\d.]+) ([-\d.]+)\)/)
          .slice(1)
          .map(Number);
        const note = doc.querySelector("[data-note-id] rect");
        window.fixture = p;
        return {
          svg,
          expected,
          actual: doc
            .querySelector(`[data-edge-id="${p.edges[0].id}"]`)
            .getAttribute("d"),
          noteCount: doc.querySelectorAll("[data-note-id]").length,
          wireCount: doc.querySelectorAll("[data-note-tether]").length,
          flags: doc.querySelectorAll("[data-milestone-id]").length,
          bounds: [
            Number(note.getAttribute("x")) + transform[0],
            Number(note.getAttribute("y")) + transform[1],
          ],
          markdown: projectMarkdown(p),
          low: projectSvg(p, "flow", 0.01),
          id: p.events[0].id,
        };
      });
      assert.equal(result.actual, result.expected);
      assert.equal(result.noteCount, 1);
      assert.equal(result.wireCount, 1);
      assert.ok(result.flags >= 1);
      assert.ok(result.bounds[0] >= 0 && result.bounds[1] >= 0);
      assert.match(result.svg, /首行/);
      assert.match(result.svg, /第二行/);
      assert.match(result.markdown, /\*\*首行\*\*/);
      assert.doesNotMatch(result.low, /data-note-tether/);
      await page.setContent(result.svg);
      await page.screenshot({
        path: process.env.TEMP + "/traceline-notes-export.png",
        fullPage: true,
      });
      // Export format tests run on the original origin and exercise the real raster/PDF pipeline.
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
      for (const format of ["png", "pdf"]) {
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          page.evaluate(async (f) => {
            const { exampleProject } = await import("/src/model.ts");
            const { exportProject } = await import("/src/export.ts");
            const p = exampleProject();
            p.events[0].note = "便笺正文";
            p.events[0].notesLayout = {
              flow: { open: true, x: -300, y: -250 },
            };
            await exportProject(p, f, "flow");
          }, format),
        ]);
        const bytes = await readFile(await download.path());
        assert.ok(bytes.length > 100);
        if (format === "pdf")
          assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
        else
          assert.deepEqual([...bytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
      }
    } finally {
      await browser.close();
      await server.close();
    }
  },
);
