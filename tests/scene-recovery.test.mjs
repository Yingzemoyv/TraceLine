import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  copyFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { createServer } from "vite";
import { chromium } from "playwright-core";

test("X01 导出实物及项目与历史恢复", { timeout: 120000 }, async () => {
  const output =
    process.env.TRACELINE_SCENE_OUTPUT ||
    (await mkdtemp(join(tmpdir(), "traceline-x01-")));
  await mkdir(output, { recursive: true });
  const server = await createServer({
    server: { port: 0, host: "127.0.0.1" },
    logLevel: "silent",
  });
  await server.listen();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 1500, height: 1000 },
      acceptDownloads: true,
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
    const seed = await page.evaluate(async () => {
      const m = await import("/src/model.ts");
      const s = await import("/src/storage.ts");
      const r = await import("/src/routing.ts");
      const p = m.exampleProject();
      p.name = "X01-共享手调线与便笺";
      p.events[0].note = "**第一便笺**\n第二行：已打开且拖远";
      p.events[0].milestone = true;
      p.events[0].notesLayout = {
        flow: { open: true, x: -320, y: -160 },
        timeline: { open: true, x: 720000, y: -160 },
      };
      p.events[0].attachments.push(
        await s.createAttachment(
          new File(["X01 附件内容"], "测试附件.txt", { type: "text/plain" }),
        ),
      );
      p.events[1].note = "第二便笺已关闭";
      p.events[1].notesLayout = {
        flow: { open: false, x: 250, y: -180 },
        timeline: { open: false, x: 720500, y: -180 },
      };
      r.acceptProjectRoutes(p);
      const before = r.deriveRoutes(p, "flow");
      const branch = p.edges[1],
        other = p.edges[2];
      const segment = before.edges
        .get(branch.id)
        .segments.find((x) => x.axis === "y" && x.members.length > 1);
      if (!segment) throw new Error("没有共享主干");
      r.moveRouteSegment(p, "flow", { segment, delta: 45 });
      const after = r.deriveRoutes(p, "flow");
      const paths = [branch.id, other.id].map((id) => after.edges.get(id).path);
      const oldPaths = [branch.id, other.id].map(
        (id) => before.edges.get(id).path,
      );
      if (paths.some((path, i) => path === oldPaths[i]))
        throw new Error("共享手调未影响两条分支");
      if (
        [branch.id, other.id].some(
          (id) => p.routing.flow.edges[id].mode !== "manual",
        )
      )
        throw new Error("共享手调模式未保存");
      localStorage.setItem(
        `traceline-camera:${p.id}:flow`,
        JSON.stringify({ x: 0, y: 0, zoom: 1 }),
      );
      window.scene = p;
      return {
        projectId: p.id,
        branchIds: [branch.id, other.id],
        eventIds: [p.events[0].id, p.events[1].id],
        paths,
        oldPaths,
        layout: p.events.map((e) => e.notesLayout),
        routing: p.routing,
        attachment: p.events[0].attachments[0],
      };
    });
    for (const format of ["json", "svg", "png", "pdf", "md"]) {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.evaluate(async (f) => {
          const p = window.scene;
          if (f === "json") (await import("/src/storage.ts")).downloadJSON(p);
          else
            await (await import("/src/export.ts")).exportProject(p, f, "flow");
        }, format),
      ]);
      await copyFile(await download.path(), join(output, `X01.${format}`));
    }
    const json = await readFile(join(output, "X01.json"), "utf8");
    const parsed = JSON.parse(json);
    assert.equal(parsed.format, "TraceLine");
    assert.deepEqual(parsed.project.routing, seed.routing);
    assert.deepEqual(
      parsed.project.events.map((e) => e.notesLayout),
      seed.layout,
    );
    const recovered = await page.evaluate(async (content) => {
      const s = await import("/src/storage.ts");
      const r = await import("/src/routing.ts");
      const restored = await s.importProject(
        new File([content], "X01.json", { type: "application/json" }),
      );
      restored.revision = await s.saveProject(restored, 0);
      const original = structuredClone(restored);
      restored.description += " 历史版本验证";
      restored.revision = await s.saveProject(restored, restored.revision);
      const history = await s.history(restored.id);
      return {
        id: restored.id,
        original,
        history: history[0].project,
        paths:
          r.deriveRoutes(restored, "flow").edges.size &&
          [restored.edges[1].id, restored.edges[2].id].map(
            (id) => r.deriveRoutes(restored, "flow").edges.get(id).path,
          ),
        historyPaths: [
          history[0].project.edges[1].id,
          history[0].project.edges[2].id,
        ].map(
          (id) => r.deriveRoutes(history[0].project, "flow").edges.get(id).path,
        ),
      };
    }, json);
    assert.notEqual(recovered.id, seed.projectId);
    assert.deepEqual(recovered.paths, seed.paths);
    assert.deepEqual(recovered.historyPaths, seed.paths);
    for (const p of [recovered.original, recovered.history]) {
      assert.deepEqual(p.routing, seed.routing);
      assert.deepEqual(
        p.events.map((e) => e.notesLayout),
        seed.layout,
      );
      assert.deepEqual(p.events[0].attachments[0], seed.attachment);
    }
    const svg = await readFile(join(output, "X01.svg"), "utf8");
    const graphic = await page.evaluate(
      ({ svg, seed }) => {
        const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
        return {
          paths: seed.branchIds.map((id) =>
            doc.querySelector(`[data-edge-id="${id}"]`)?.getAttribute("d"),
          ),
          open: !!doc.querySelector(`[data-note-id="${seed.eventIds[0]}"]`),
          closed: !!doc.querySelector(`[data-note-id="${seed.eventIds[1]}"]`),
          tether: !!doc.querySelector(
            `[data-note-tether="${seed.eventIds[0]}"]`,
          ),
          flag: !!doc.querySelector(
            `[data-milestone-id="${seed.eventIds[0]}"]`,
          ),
          text: doc.documentElement.textContent,
        };
      },
      { svg, seed },
    );
    assert.deepEqual(graphic.paths, seed.paths);
    assert.equal(graphic.open, true);
    assert.equal(graphic.closed, false);
    assert.equal(graphic.tether, true);
    assert.equal(graphic.flag, true);
    assert.match(graphic.text, /第一便笺/);
    assert.match(graphic.text, /测试附件/);
    const markdown = await readFile(join(output, "X01.md"), "utf8");
    assert.match(markdown, /\*\*第一便笺\*\*/);
    assert.match(markdown, /第二便笺已关闭/);
    assert.match(markdown, /测试附件/);
    const viewer = await context.newPage();
    await viewer.goto(pathToFileURL(join(output, "X01.svg")).href);
    await viewer.locator("svg").waitFor();
    await viewer.goto("about:blank");
    await viewer.setContent(svg);
    await viewer.screenshot({
      path: join(output, "查看-SVG.png"),
      fullPage: true,
    });
    await viewer.goto(pathToFileURL(join(output, "X01.png")).href);
    assert.ok(
      await viewer
        .locator("img")
        .evaluate((img) => img.naturalWidth > 0 && img.naturalHeight > 0),
    );
    await viewer.screenshot({
      path: join(output, "查看-PNG.png"),
      fullPage: true,
    });
    execFileSync("pdftoppm", [
      "-f",
      "1",
      "-l",
      "1",
      "-singlefile",
      "-scale-to",
      "1500",
      "-png",
      join(output, "X01.pdf"),
      join(output, "查看-PDF-第1页"),
    ]);
    await viewer.goto(pathToFileURL(join(output, "查看-PDF-第1页.png")).href);
    assert.ok(
      await viewer
        .locator("img")
        .evaluate((img) => img.naturalWidth > 0 && img.naturalHeight > 0),
    );
    await viewer.goto("about:blank");
    await viewer.setContent('<!doctype html><meta charset="utf-8"><pre></pre>');
    await viewer.locator("pre").evaluate((pre, text) => {
      pre.textContent = text;
    }, markdown);
    await viewer.screenshot({
      path: join(output, "查看-Markdown.png"),
      fullPage: true,
    });
    await writeFile(
      join(output, "核对结果.json"),
      JSON.stringify(
        {
          seed,
          recoveredId: recovered.id,
          paths: recovered.paths,
          historyPaths: recovered.historyPaths,
          graphic,
        },
        null,
        2,
      ),
    );
    await writeFile(
      join(output, "验收记录.md"),
      `# X01 综合验收\n\n隔离 Chrome 会话中创建六卡六线示例；共享分支主干移动 45 世界坐标单位，一张便笺展开并拖远、另一张关闭，含里程碑和文本附件。\n\n- JSON：作为新项目导入并保存，项目 ID 已变化；再次保存后读取历史快照，比较两条手调线路、两个视图的便笺开合与坐标、附件内容，均一致。\n- SVG：打开实际导出文件，检查共享路由、展开便笺、虚线、里程碑及附件名称，关闭便笺不显示。\n- PNG：打开实际导出文件并检查图像尺寸。\n- PDF：使用 pdftoppm 渲染实际导出 PDF 第一页并打开图像。\n- Markdown：读取实际导出文件，核对两条备注和附件名称。\n\n截图、五种导出文件与机器可读核对结果位于本目录。项目导入和历史读取使用应用的存储模块，非 UI 菜单操作。\n`,
    );
    console.log(`X01 evidence: ${output}`);
    await context.close();
  } finally {
    await browser.close();
    await server.close();
  }
});
