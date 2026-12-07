import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";

test("N01 N02 里程碑与多张便笺", { timeout: 90000 }, async () => {
  const server = await createServer({
    server: { port: 0, host: "127.0.0.1" },
    logLevel: "silent",
  });
  await server.listen();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1560, height: 980 },
    });
    page.setDefaultTimeout(8000);
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
    const thresholds = await page.evaluate(async () => {
      const { noteTether } = await import("/src/notes.ts");
      const card = { x: 0, y: 0, w: 100, h: 100 };
      const note = { x: 125, y: 0, w: 260, h: 220 };
      return [
        noteTether(card, note, 1),
        noteTether(card, note, 0.5),
        noteTether(card, { ...note, x: 124 }, 1),
      ];
    });
    assert.ok(thresholds[0]);
    assert.equal(thresholds[1], null);
    assert.equal(thresholds[2], null);
    await page.locator(".newproject").click();
    await page.getByLabel("项目名称").fill("便笺测试");
    await page.getByRole("button", { name: "创建项目", exact: true }).click();
    const button = (name) => page.getByRole("button", { name, exact: true });
    for (const [kind, title] of [
      ["普通事件", "第一事件"],
      ["分支", "第二决策"],
    ]) {
      await button(kind).click();
      const field = page.getByRole("textbox", { name: "标题", exact: true });
      await field.fill(title);
      await field.press("Enter");
      await page.getByRole("checkbox", { name: "里程碑" }).check();
      await button("备注与附件").click();
      await page.getByLabel("备注内容").fill("**" + title + "备注**");
      await page.getByLabel("备注内容").press("Tab");
      await button("关闭属性").click();
    }
    await button("流程图").click();
    await page.getByTitle("适应窗口", { exact: true }).click();
    await page.waitForTimeout(350);
    assert.equal(await page.locator(".tl-milestone").count(), 2);
    const cards = page.locator(".react-flow__node-card");
    await cards.filter({ hasText: "第一事件" }).getByTitle("打开笔记").click();
    await cards.filter({ hasText: "第二决策" }).getByTitle("打开笔记").click();
    assert.equal(await page.locator(".tl-sticky").count(), 2);
    const first = page.getByLabel("第一事件的便笺");
    await first.getByRole("button", { name: "编辑" }).click();
    await first.getByLabel("便笺内容").fill("修改后的 **备注**");
    await first.getByLabel("便笺内容").press("Tab");
    await first.getByText("备注", { exact: true }).waitFor();
    await first.getByRole("button", { name: "编辑" }).click();
    const editor = first.getByLabel("便笺内容");
    await editor.fill("不应保存的更改");
    await editor.evaluate((element) => {
      element.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      element.blur();
    });
    assert.doesNotMatch(await first.innerText(), /不应保存的更改/);
    assert.match(await first.innerText(), /修改后的/);
    const box = await first.locator(".tl-sticky-head").boundingBox();
    const before = await first.evaluate((node) => [
      node.style.left,
      node.style.top,
    ]);
    const head = first.locator(".tl-sticky-head");
    await head.evaluate((element) => {
      const send = (target, type, id, x) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            button: 0,
            pointerId: id,
            pointerType: "touch",
            clientX: x,
            clientY: 20,
          }),
        );
      send(element, "pointerdown", 41, 20);
      send(window, "pointermove", 41, 120);
      send(element, "pointerdown", 42, 20);
      send(window, "pointercancel", 41, 120);
      send(window, "pointermove", 42, 240);
      send(window, "pointerup", 42, 240);
    });
    await page.waitForTimeout(50);
    assert.deepEqual(
      await first.evaluate((node) => [node.style.left, node.style.top]),
      before,
    );
    await head.focus();
    for (let i = 0; i < 6; i++) await page.keyboard.down("ArrowRight");
    await page.keyboard.up("ArrowRight");
    await page.waitForFunction(
      ({ before }) =>
        document.querySelector('[aria-label="第一事件的便笺"]').style.left !==
        before,
      { before: before[0] },
    );
    await page.getByTitle("撤销", { exact: true }).click();
    await page.waitForFunction(
      ({ before }) =>
        document.querySelector('[aria-label="第一事件的便笺"]').style.left ===
        before,
      { before: before[0] },
    );
    assert.deepEqual(
      await first.evaluate((node) => [node.style.left, node.style.top]),
      before,
    );
    await page.mouse.move(box.x + 25, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 125, box.y + 80, { steps: 5 });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.deepEqual(
      await first.evaluate((node) => [node.style.left, node.style.top]),
      before,
    );
    await page.mouse.move(box.x + 25, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 325, box.y + 180, { steps: 10 });
    await page.mouse.up();
    assert.ok((await page.locator(".tl-note-wire").count()) >= 1);
    const moved = await first.evaluate((node) => [
      node.style.left,
      node.style.top,
    ]);
    assert.notDeepEqual(moved, before);
    await page.getByLabel("第二决策的便笺").getByLabel("关闭便笺").click();
    await page.getByText("本地已保存", { exact: true }).waitFor();
    await page.reload();
    await page.getByLabel("第一事件的便笺").waitFor();
    assert.equal(await page.locator(".tl-sticky").count(), 1);
    assert.deepEqual(
      await first.evaluate((node) => [node.style.left, node.style.top]),
      moved,
    );
    assert.match(await first.innerText(), /修改后的/);
    await head.evaluate((element) => {
      element.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          pointerId: 51,
          clientX: 20,
          clientY: 20,
        }),
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          pointerId: 51,
          clientX: 120,
          clientY: 80,
        }),
      );
    });
    await button("时间线").click();
    assert.equal(await page.locator(".tl-sticky").count(), 0);
    await page.evaluate(() =>
      window.dispatchEvent(
        new PointerEvent("pointerup", {
          pointerId: 51,
          clientX: 200,
          clientY: 100,
        }),
      ),
    );
    await button("流程图").click();
    await page.getByLabel("第一事件的便笺").waitFor();
    assert.deepEqual(
      await first.evaluate((node) => [node.style.left, node.style.top]),
      moved,
    );
  } finally {
    await browser.close();
    await server.close();
  }
});
