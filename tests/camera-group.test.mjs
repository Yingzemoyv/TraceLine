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


test("分组底色拖动成员并撤销，四边预览保持节点和连线可见", { timeout: 120000 }, async (t) => {
  const gid = "camera-group";
  const { page, p, exported } = await setup(t, (project) => {
    project.events[0].groupId = gid;
    project.events[1].groupId = gid;
    project.groups = [{ id: gid, title: "分组", start: time - 100 * minute, end: time + 260 * minute, y: 80, height: 500, fill: "#b5c6ee" }];
    project.edges = [{ id: "edge-test", source: project.events[0].id, target: project.events[1].id, sourceHandle: "right", targetHandle: "left", label: "", color: "#6475a3", style: "step" }];
  });
  const group = page.locator(`[data-id="${gid}"]`);
  const edge = page.locator('.react-flow__edge[data-id="edge-test"]');
  await edge.locator('.react-flow__edge-interaction').click({ force: true });
  await edge.waitFor({ state: 'visible' });
  assert.ok(await edge.evaluate(el => el.classList.contains('selected')), '分组内连线可单独选中');
  const before = await exported();
  const box = await group.boundingBox();
  const x = box.x + box.width * .78, y = box.y + box.height * .82;
  assert.equal(await page.evaluate(({x,y}) => document.elementFromPoint(x,y)?.className, {x,y}), "tl-group");
  await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+45,y+30,{steps:12}); await page.mouse.up();
  const moved = await exported();
  assert.notEqual(moved.groups[0].start,before.groups[0].start);
  assert.equal(moved.events[0].time-before.events[0].time,moved.groups[0].start-before.groups[0].start);
  await page.getByTitle("撤销", {exact:true}).click();
  assert.deepEqual((await exported()).groups,before.groups);
  for (const [side,dx,dy] of [["left",-35,0],["right",35,0],["top",0,-35],["bottom",0,35]]) {
    await page.evaluate(() => { window.__frames = []; window.__record = true; const sample = () => { if (!window.__record) return; window.__frames.push({hidden:[...document.querySelectorAll('.react-flow__node-card')].filter(n => getComputedStyle(n).visibility === 'hidden').length,edges:[...document.querySelectorAll('.react-flow__edge-path')].filter(e => getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none').length}); requestAnimationFrame(sample); }; requestAnimationFrame(sample); });
    await drag(page, group.locator(`.tl-group-resize.${side}`), dx, dy);
    const frames = await page.evaluate(() => { window.__record = false; return window.__frames; });
    assert.ok(frames.length > 0);
    assert.ok(frames.every(f => f.hidden === 0 && f.edges === 1), `${side}: ${JSON.stringify(frames.filter(f => f.hidden || f.edges !== 1))}`);
    await page.getByTitle("撤销", {exact:true}).click();
    await drag(page, group.locator(`.tl-group-resize.${side}`), dx, dy, true);
    assert.deepEqual((await exported()).groups,before.groups);
  }
});

test("空白视野刷新后保留，并可返回内容或定位选中事件", {timeout:120000}, async (t) => {
  const {page, p, card, exported} = await setup(t, (project) => { project.events[0].anchor = {cardLeftTime: time + 30 * minute, y: 220}; });
  const id = p.events[0].id;
  await card(id).click();
  const doc = await exported();
  const cameraKey = `traceline-camera:${doc.id}:timeline`;
  const camera = {x: 0, y: 0, zoom: 1};
  await page.evaluate(({cameraKey,camera}) => localStorage.setItem(cameraKey,JSON.stringify(camera)), {cameraKey,camera});
  await page.reload();
  await page.getByText("当前视野没有项目内容").waitFor();
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)),cameraKey),camera);
  await page.getByRole("button",{name:"返回项目内容"}).click();
  await page.getByText("当前视野没有项目内容").waitFor({state:"hidden"});
  await card(id).click();
  // Pan on the ruler into a distant date without changing the event.
  const ruler = await page.locator('.tl-ruler').boundingBox();
  await page.mouse.move(ruler.x+ruler.width/2,ruler.y+30); await page.mouse.down(); await page.mouse.move(ruler.x+ruler.width/2+1400,ruler.y+30,{steps:10}); await page.mouse.up();
  await page.getByRole('button',{name:'定位到选中事件'}).click();
  await page.getByText("当前视野没有项目内容").waitFor({state:"hidden"});
  const after = await exported();
  assert.equal(after.events.find(e=>e.id===id).time,doc.events.find(e=>e.id===id).time);
  assert.deepEqual(after.events.find(e=>e.id===id).anchor,doc.events.find(e=>e.id===id).anchor);
});


test("六卡六线及两张便笺在四边缩放逐帧稳定", { timeout: 120000 }, async (t) => {
  const gid = "large-group";
  const {page} = await setup(t, project => {
    project.events.push(...project.events.map((e,i) => ({...structuredClone(e), id: `extra-${i}`, time: e.time+60*minute, y: e.y+65})));
    project.events.forEach((e,i) => {
      e.groupId = gid;
      if (i < 2) { e.note = `备注 ${i}`; e.notesLayout = {timeline: {open:true, x: 10000+i*300, y: 80}}; }
    });
    project.groups = [{id:gid,title:"六卡分组",start:time-120*minute,end:time+420*minute,y:60,height:700,fill:"#b5c6ee"}];
    project.edges = project.events.map((e,i) => ({id:`line-${i}`,source:e.id,target:project.events[(i+1)%6].id,sourceHandle:"right",targetHandle:"left",label:"",color:"#6475a3",style:"step"}));
  });
  assert.equal(await page.locator('.tl-sticky').count(),2);
  const group = page.locator(`[data-id="${gid}"]`);
  const pane = await page.locator('.react-flow__pane').boundingBox();
  await page.mouse.move(pane.x + pane.width - 20, pane.y + pane.height / 2);
  await page.mouse.down(); await page.mouse.move(pane.x + pane.width - 20, pane.y + pane.height / 2 + 60, {steps:8}); await page.mouse.up();
  for (const [side,dx,dy] of [["left",-30,0],["right",30,0],["top",0,-30],["bottom",0,30]]) {
    await page.evaluate(() => { window.__frames = []; window.__record = true; const sample = () => { if (!window.__record) return; window.__frames.push({hidden:[...document.querySelectorAll('.react-flow__node-card')].filter(n => getComputedStyle(n).visibility === 'hidden').length,edges:[...document.querySelectorAll('.react-flow__edge-path')].filter(e => getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none').length, notes:[...document.querySelectorAll('.tl-sticky')].map(e => [e.style.left,e.style.top])}); requestAnimationFrame(sample); }; requestAnimationFrame(sample); });
    await drag(page,group.locator(`.tl-group-resize.${side}`),dx,dy);
    const frames = await page.evaluate(() => { window.__record=false; return window.__frames; });
    assert.ok(frames.length > 0);
    assert.ok(frames.every(f=>!f.hidden && f.edges===6 && JSON.stringify(f.notes)===JSON.stringify(frames[0].notes)),`${side}: ${JSON.stringify(frames.filter(f=>f.hidden || f.edges!==6 || JSON.stringify(f.notes)!==JSON.stringify(frames[0].notes)))}`);
    await page.getByTitle('撤销',{exact:true}).click();
    await drag(page,group.locator(`.tl-group-resize.${side}`),dx,dy,true);
  }
});
