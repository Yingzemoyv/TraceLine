import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";

async function setup(t, name, configure = () => {}) {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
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
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const { exampleProject } = await server.ssrLoadModule("/src/model.ts");
  const project = exampleProject();
  project.name = name;
  configure(project);
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
  await page.locator(".project-heading h1").waitFor();
  await page.locator('input[accept*="json"]').setInputFiles({
    name: "route.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ format: "TraceLine", version: 1, project }),
    ),
  });
  await page.getByRole("heading", { name, exact: true }).waitFor();
  await page.getByRole("button", { name: "流程图", exact: true }).click();
  const edge = (id) => page.locator('.react-flow__edge[data-id="' + id + '"]');
  const path = (id) => edge(id).locator(".react-flow__edge-path");
  await path(project.edges[0].id).waitFor({ state: "attached" });
  await page.waitForTimeout(400);
  return { project, page, edge, path };
}
test(
  "浏览器可拖动共享竖主干，Esc、一次撤销和刷新均保留预期位置",
  { timeout: 45000 },
  async (t) => {
    const { project, page, edge, path } = await setup(t, "公共主干交互");
    const [, branch, peer] = project.edges;

    const shapes = () =>
      Promise.all([branch.id, peer.id].map((id) => path(id).getAttribute("d")));
    const before = await shapes();
    async function selectBranch() {
      if (
        await edge(branch.id).evaluate((element) =>
          element.classList.contains("selected"),
        )
      )
        return;
      const point = await path(branch.id).evaluate((element) => {
        const local = element.getPointAtLength(element.getTotalLength() * 0.66);
        const screen = local.matrixTransform(element.getScreenCTM());
        return { x: screen.x, y: screen.y };
      });
      await page.mouse.click(point.x, point.y);
    }
    async function dragTrunk(cancel) {
      await selectBranch();
      const control = edge(branch.id)
        .locator('.tl-route-segment[data-axis="y"][data-shared="true"]')
        .first();
      const hit = await control.locator("circle").evaluate((element) => {
        const p = new DOMPoint(
          element.cx.baseVal.value,
          element.cy.baseVal.value,
        ).matrixTransform(element.getScreenCTM());
        return { x: p.x, y: p.y };
      });
      await page.mouse.move(hit.x, hit.y);
      await page.mouse.down();
      await page.mouse.move(hit.x + 18, hit.y, { steps: 12 });
      await page.waitForFunction(
        ([id, d]) =>
          document
            .querySelector(
              '.react-flow__edge[data-id="' + id + '"] .react-flow__edge-path',
            )
            ?.getAttribute("d") !== d,
        [branch.id, before[0]],
      );
      const preview = await shapes();
      assert.ok(
        preview.every((d, i) => d !== before[i]),
        "主干预览联动两条线",
      );
      if (cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
    }

    await dragTrunk(true);
    assert.deepEqual(await shapes(), before);
    await dragTrunk(false);
    const manual = await shapes();
    await page.getByTitle("撤销", { exact: true }).click();
    assert.deepEqual(await shapes(), before);
    await dragTrunk(false);
    assert.deepEqual(await shapes(), manual);
    await page.getByText("本地已保存", { exact: true }).waitFor();
    await page.reload();
    await page
      .getByRole("heading", { name: project.name, exact: true })
      .waitFor();
    if ((await shapes())[0] !== manual[0]) {
      await page.getByRole("button", { name: "流程图", exact: true }).click();
    }
    assert.deepEqual(await shapes(), manual);
  },
);

test(
  "拖动近处障碍后接受自动绕路，并在障碍移开和刷新后保留",
  { timeout: 45000 },
  async (t) => {
    const { project, page, path } = await setup(t, "避让后保留", (p) => {
      p.events = [p.events[0], p.events[2], p.events[3]];
      for (const [i, event] of p.events.entries()) {
        event.flow = { x: [120, 650, 380][i], y: i === 2 ? 390 : 105 };
        event.groupId = null;
      }
      p.edges = [{ ...p.edges[0], target: p.events[1].id }];
    });

    const id = project.edges[0].id;
    const card = page.locator(
      '.react-flow__node[data-id="' + project.events[2].id + '"]',
    );
    const shape = () => path(id).getAttribute("d");
    const before = await shape();
    const lineY = await path(id).evaluate((element) => {
      const point = element.getPointAtLength(element.getTotalLength() / 2);
      return point.matrixTransform(element.getScreenCTM()).y;
    });
    async function moveCard(y) {
      const box = await card.boundingBox();
      assert.ok(box);
      const x = box.x + box.width / 2;
      await page.mouse.move(x, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 20 });
      await page.mouse.up();
      await page.waitForTimeout(160);
    }
    const initial = await card.boundingBox();
    const originalY = initial.y + initial.height / 2;
    await moveCard(originalY - 30);
    assert.equal(await shape(), before);
    await moveCard(lineY);
    const detour = await shape();
    assert.notEqual(detour, before);
    await moveCard(originalY);
    assert.equal(await shape(), detour);
    await page.reload();
    await page
      .getByRole("heading", { name: project.name, exact: true })
      .waitFor();
    if ((await shape()) !== detour)
      await page.getByRole("button", { name: "流程图", exact: true }).click();
    assert.equal(await shape(), detour);
  },
);

test(
  "共享主干拖动中撤销、恢复历史或删除时，松手不会写回旧预览",
  { timeout: 45000 },
  async (t) => {
    const { project, page, edge, path } = await setup(t, "撤销时取消旧手势");
    const [, branch, peer] = project.edges;
    const shapes = () =>
      Promise.all([branch.id, peer.id].map((id) => path(id).getAttribute("d")));
    const before = await shapes();

    async function holdMovingTrunk(delta) {
      if (
        !(await edge(branch.id).evaluate((element) =>
          element.classList.contains("selected"),
        ))
      ) {
        const hit = await path(branch.id).evaluate((element) => {
          const point = element.getPointAtLength(
            element.getTotalLength() * 0.66,
          );
          const screen = point.matrixTransform(element.getScreenCTM());
          return { x: screen.x, y: screen.y };
        });
        await page.mouse.click(hit.x, hit.y);
      }
      const control = edge(branch.id)
        .locator('.tl-route-segment[data-axis="y"][data-shared="true"] circle')
        .first();
      const hit = await control.evaluate((element) => {
        const point = new DOMPoint(
          element.cx.baseVal.value,
          element.cy.baseVal.value,
        ).matrixTransform(element.getScreenCTM());
        return { x: point.x, y: point.y };
      });
      const prior = await shapes();
      await page.mouse.move(hit.x, hit.y);
      await page.mouse.down();
      await page.mouse.move(hit.x + delta, hit.y, { steps: 12 });
      assert.ok((await shapes()).every((d, i) => prior[i] !== d));
    }

    await holdMovingTrunk(18);
    await page.mouse.up();
    const manual = await shapes();
    await holdMovingTrunk(-22);
    await page.keyboard.press("Control+z");
    const whileUndone = await shapes();
    await page.mouse.up();
    assert.deepEqual(whileUndone, before);
    assert.deepEqual(await shapes(), before);

    await page.keyboard.press("Control+Shift+z");
    assert.deepEqual(await shapes(), manual);
    await holdMovingTrunk(25);
    // Invoke the toolbar while Playwright's actual pointer remains held.
    await page
      .getByTitle("历史版本", { exact: true })
      .evaluate((button) => button.click());
    const oldest = page
      .getByRole("button", { name: "恢复", exact: true })
      .last();
    await oldest.evaluate((button) => button.click());
    await page
      .getByRole("button", { name: "确认恢复", exact: true })
      .evaluate((button) => button.click());
    await page
      .getByRole("heading", { name: "历史版本", exact: true })
      .waitFor({ state: "hidden" });
    const whileRestored = await shapes();
    await page.mouse.up();
    assert.deepEqual(whileRestored, before);
    assert.deepEqual(await shapes(), before);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await shapes(), manual);

    await holdMovingTrunk(25);
    await page.keyboard.press("Delete");
    await edge(branch.id).waitFor({ state: "detached" });
    const whileDeleted = await path(peer.id).getAttribute("d");
    await page.mouse.up();
    assert.equal(whileDeleted, manual[1]);
    assert.equal(await path(peer.id).getAttribute("d"), manual[1]);
    assert.equal(await edge(branch.id).count(), 0);
  },
);
