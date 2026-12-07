import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

test('V01 V02 六卡六线相机在项目操作与刷新中保持', {timeout:120000}, async t => {
  const server = await createServer({server:{host:'127.0.0.1',port:0},logLevel:'silent'}); await server.listen();
  const browser = await chromium.launch({channel:'chrome'});
  t.after(async()=>{await browser.close(); await server.close()});
  const page = await browser.newPage({viewport:{width:1600,height:1000},acceptDownloads:true});
  page.setDefaultTimeout(8000);
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  const {exampleProject}=await server.ssrLoadModule('/src/model.ts');
  const project=exampleProject(); project.name='相机六卡验收';
  project.events[0].anchor={cardLeftTime:project.events[0].time+3600000,y:project.events[0].y+30};
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
  await page.locator('input[accept*="json"]').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'TraceLine',version:1,project}))});
  await page.getByRole('heading',{name:project.name,exact:true}).waitFor();
  const active = () => page.evaluate(()=>localStorage.getItem('traceline.active'));
  const id=await active(), key=`traceline-camera:${id}:timeline`;
  const snapshots=[];
  const snapshot=async label=>{
    await page.waitForTimeout(200);
    const state=await page.evaluate((key)=>{
      const root=document.querySelector('.tl-canvas')?.getBoundingClientRect();
      const nodes=[...document.querySelectorAll('.react-flow__node-card')];
      const visible=nodes.filter(n=>{const r=n.getBoundingClientRect();const s=getComputedStyle(n);return s.visibility!=='hidden' && s.opacity!=='0' && root && r.right>root.left && r.left<root.right && r.bottom>root.top+66 && r.top<root.bottom}).length;
      const active=localStorage.getItem('traceline.active'); return {camera:JSON.parse(localStorage.getItem(key)||'null'),active,activeCamera:JSON.parse(localStorage.getItem(`traceline-camera:${active}:timeline`)||'null'),visible,nodes:nodes.length,edges:document.querySelectorAll('.react-flow__edge-path').length,status:document.querySelector('.statusbar')?.innerText};
    },key);
    snapshots.push({label,...state}); return state;
  };
  const assertSix=s=>{assert.equal(s.nodes,6); assert.equal(s.edges,6); assert.match(s.status,/6 个事件/);assert.match(s.status,/6 条连接/)};
  await page.getByTitle('适应窗口',{exact:true}).click(); await page.waitForTimeout(500);
  let state=await snapshot('初始适应'); assertSix(state); assert.ok(state.visible>0);
  const card=page.locator(`.react-flow__node[data-id="${project.events[0].id}"]`);
  await card.click();
  const title=page.getByRole('textbox',{name:'标题',exact:true});
  const old=await title.inputValue(); await title.fill(old+' test'); await title.press('Tab');
  await page.getByTitle('撤销',{exact:true}).click();
  let ruler=await page.locator('.tl-ruler').boundingBox();
  // Real ruler drags, with the selected card preserved, navigate away from the project.
  for (let i=0;i<3;i++) {await page.mouse.move(ruler.x+100,ruler.y+30); await page.mouse.down(); await page.mouse.move(ruler.x+ruler.width-20,ruler.y+30,{steps:8}); await page.mouse.up();}
  await page.getByText('当前视野没有项目内容').waitFor();
  state=await snapshot('主动平移空白'); assertSix(state); assert.equal(state.visible,0); const blank=state.camera;
  await page.getByTitle('重做',{exact:true}).click(); await page.getByTitle('撤销',{exact:true}).click();
  state=await snapshot('空白视野重做撤销'); assertSix(state); assert.deepEqual(state.camera,blank);
  await page.getByLabel('关闭属性').click(); state=await snapshot('空白关闭属性'); assertSix(state); assert.deepEqual(state.camera,blank);
  await page.getByRole('button',{name:'事件列表',exact:true}).click();
  await page.getByRole('button',{name:'查看 '+old,exact:true}).click();
  await page.getByRole('button',{name:'时间线',exact:true}).click();
  await page.getByLabel('关闭属性').waitFor(); state=await snapshot('列表打开属性后返回'); assertSix(state); assert.deepEqual(state.camera,blank);
  await page.getByLabel('关闭属性').click();
  await page.reload(); await page.getByText('当前视野没有项目内容').waitFor(); state=await snapshot('刷新空白'); assertSix(state); assert.equal(state.visible,0); assert.deepEqual(state.camera,blank);
  await page.getByRole('button',{name:'流程图',exact:true}).click();
  await page.getByRole('button',{name:'时间线',exact:true}).click();
  await page.getByText('当前视野没有项目内容').waitFor(); state=await snapshot('切视图'); assertSix(state); assert.deepEqual(state.camera,blank);
  // Exercise fast remounts as well as a different project.
  for(let i=0;i<3;i++){ await page.getByRole('button',{name:'流程图',exact:true}).click(); await page.getByRole('button',{name:'时间线',exact:true}).click(); }
  await page.getByText('当前视野没有项目内容').waitFor(); state=await snapshot('快速切视图'); assertSix(state); assert.deepEqual(state.camera,blank);
  await page.locator('.newproject').click(); await page.getByLabel('项目名称').fill('相机切换对照'); await page.getByRole('button',{name:'创建项目',exact:true}).click();
  await page.locator('.project-row').filter({hasText:project.name}).locator('button').first().click();
  await page.getByText('当前视野没有项目内容').waitFor(); state=await snapshot('切项目'); assertSix(state); assert.deepEqual(state.camera,blank);
  for(let i=0;i<3;i++) {
    await page.locator('.project-row').filter({hasText:'相机切换对照'}).locator('button').first().click();
    await page.locator('.project-row').filter({hasText:project.name}).locator('button').first().click();
  }
  await page.getByText('当前视野没有项目内容').waitFor(); state=await snapshot('快速切项目'); assertSix(state); assert.deepEqual(state.camera,blank);
  await page.getByRole('button',{name:'导入 / 导出',exact:true}).click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出完整项目 JSON',exact:true}).click()]);
  const data=JSON.parse(await readFile(await download.path(),'utf8')); assert.equal(data.project.events.length,6); assert.equal(data.project.edges.length,6);
  state=await snapshot('导出'); assertSix(state); assert.deepEqual(state.camera,blank);
  await page.locator('input[accept*="json"]').setInputFiles(await download.path());
  await page.getByText('已恢复为独立项目').waitFor();
  state=await snapshot('导入副本'); assertSix(state); assert.ok(state.visible>0); assert.notEqual(state.activeCamera, null);
  assert.notEqual(await active(),id);
  // Return to original: its intentional blank view must remain intact.
  await page.locator('.project-row').filter({hasText:project.name}).locator('button').first().click();
  await page.getByText('当前视野没有项目内容').waitFor(); state=await snapshot('从导入副本返回'); assertSix(state); assert.deepEqual(state.camera,blank);
  await page.getByRole('button',{name:'返回项目内容'}).click(); await page.getByText('当前视野没有项目内容').waitFor({state:'hidden'}); await page.waitForTimeout(350);
  await card.click(); await page.getByLabel('关闭属性').click();
  ruler=await page.locator('.tl-ruler').boundingBox();
  for (let i=0;i<13;i++) { await page.getByTitle('缩小',{exact:true}).click(); await page.waitForTimeout(200); }
  ruler=await page.locator('.tl-ruler').boundingBox();
  for(let i=0;i<2;i++){await page.mouse.move(ruler.x+ruler.width-30,ruler.y+30);await page.mouse.down();await page.mouse.move(ruler.x+20,ruler.y+30,{steps:8});await page.mouse.up();}
  const far=await snapshot('跨年空白'); assertSix(far); assert.equal(far.visible,0);
  const year=await page.evaluate(({camera}) => {const canvas=document.querySelector('.tl-canvas').getBoundingClientRect();const x=(canvas.width/2-camera.x)/camera.zoom;return new Date(Date.UTC(2026,0,1)+(x/1.5)*60000).getUTCFullYear()}, far);
  assert.ok(year>=2027, `跨年后中心年份 ${year}`);
  await page.getByRole('button',{name:'定位到选中事件'}).click(); await page.getByText('当前视野没有项目内容').waitFor({state:'hidden'}); await page.waitForTimeout(350);
  state=await snapshot('定位选中事件'); assertSix(state); assert.ok(state.visible>0);
  await page.getByRole('button',{name:'导入 / 导出',exact:true}).click();
  const [last]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出完整项目 JSON',exact:true}).click()]);
  const result=JSON.parse(await readFile(await last.path(),'utf8')).project;
  const event=result.events.find(e=>e.id===project.events[0].id); assert.equal(event.time,project.events[0].time); assert.deepEqual(event.anchor,project.events[0].anchor);
  assert.deepEqual(errors,[]); console.log('V01/V02 snapshots:',JSON.stringify(snapshots));
});
