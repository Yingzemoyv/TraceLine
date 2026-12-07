import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

test(
  '从空白 CPU 项目建立分支并汇合、恢复和导出',
  { timeout: 120000 },
  async () => {
    const server = await createServer({
      server: { port: 0, host: '127.0.0.1' },
      logLevel: 'silent',
    });
    await server.listen();
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      const page = await browser.newPage({
        viewport: { width: 1560, height: 980 },
        acceptDownloads: true,
      });
      page.setDefaultTimeout(7000);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const button = (name) => page.getByRole('button', { name, exact: true });
      await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
      await page.locator('.newproject').click();
      await page.getByLabel('项目名称').fill('CPU设计与验证');
      await button('创建项目').click();
      await page.getByRole('heading', { name: 'CPU设计与验证' }).waitFor();
      assert.equal(await page.locator('.tl-card').count(), 0);
      const titles = [
        '完成初版设计',
        '选择优化方案',
        '增加流水线',
        '调整组合逻辑',
        '统一验证',
      ];
      for (const [index, title] of titles.entries()) {
        await button(index === 1 ? '分支' : '普通事件').click();
        const field = page.getByRole('textbox', { name: '标题', exact: true });
        await field.fill(title);
        await field.press('Enter');
        const time = page.getByLabel('发生时间', { exact: true });
        await time.fill(
          '2026-12-03T' + String(index + 12).padStart(2, '0') + ':00',
        );
        await time.press('Tab');
        if (index === 2) {
          await button('青绿').click();
          await button('备注与附件').click();
          const note = page.getByLabel('备注内容');
          await note.fill('**验证通过**，保留中文记录。');
          await note.press('Tab');
          await page
            .locator('.inspector input[type=file]')
            .setInputFiles({
              name: '说明.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('阶段证据'),
            });
          await page.locator('.attachment a').waitFor();
        }
        await button('关闭属性').click();
      }
      await button('流程图').click();
      await page.getByTitle('适应窗口', { exact: true }).click();
      await page.waitForTimeout(500);
      const card = (i) =>
        page
          .locator('.react-flow__node-card')
          .filter({ has: page.locator('strong', { hasText: titles[i] }) });
      for (const [a, b] of [
        [0, 1],
        [1, 2],
        [1, 3],
        [2, 4],
        [3, 4],
      ]) {
        const start = card(a).locator('[data-handleid=right]'),
          end = card(b).locator('[data-handleid=left]');
        const s = await start.boundingBox(),
          t = await end.boundingBox();
        await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
        await page.mouse.down();
        await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, {
          steps: 20,
        });
        await page.mouse.up();
      }
      assert.equal(await page.locator('.react-flow__edge').count(), 5);
      const grip = await page.locator('.splitter').boundingBox();
      await page.mouse.move(grip.x + 3, grip.y + 100);
      await page.mouse.down();
      await page.mouse.move(285, grip.y + 100, { steps: 8 });
      await page.mouse.up();
      await button('折叠侧栏').click();
      await button('展开侧栏').click();
      await page.getByText('本地已保存', { exact: true }).waitFor();
      await page.reload();
      await page.locator('.tl-card').first().waitFor();
      await page.waitForFunction(
        () => document.querySelectorAll('.react-flow__edge').length === 5,
      );
      assert.ok((await page.locator('.sidebar').boundingBox()).width > 275);
      const exported = async (label) => {
        await button('导入 / 导出').click();
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          button(label).click(),
        ]);
        return {
          name: download.suggestedFilename(),
          bytes: await readFile(await download.path()),
        };
      };
      const file = await exported('导出完整项目 JSON');
      const payload = JSON.parse(file.bytes.toString());
      const doc = payload.project ?? payload;
      assert.equal(doc.events.length, 5);
      assert.equal(doc.edges.length, 5);
      const green = doc.events.find((e) => e.title === titles[2]);
      assert.equal(green.fill, '#e6f4ec');
      assert.match(green.note, /验证通过/);
      assert.equal(
        Buffer.from(green.attachments[0].data, 'base64').toString(),
        '阶段证据',
      );
      for (const [label, sig] of [
        ['SVG', '<svg'],
        ['PNG', 'PNG'],
        ['PDF', '%PDF'],
        ['Markdown', 'CPU设计与验证'],
      ]) {
        const f = await exported('导出 ' + label);
        assert.ok(f.bytes.includes(Buffer.from(sig)), f.name);
      }
      await page
        .locator('input[accept*="json"]')
        .setInputFiles({
          name: '恢复.json',
          mimeType: 'application/json',
          buffer: file.bytes,
        });
      await page.getByText('已恢复为独立项目').waitFor();
      await button('事件列表').click();
      await page.getByPlaceholder('查找标题、标签或备注').fill('流水线');
      assert.equal(await page.locator('tbody tr').count(), 1);
      assert.equal(await page.locator('.project-row').count(), 3);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      await server.close();
    }
  },
);
