import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

test(
  '保存串行、失败重试与另存副本保留最新草稿',
  { timeout: 30000 },
  async () => {
    const plugin = {
      name: 'workspace-test',
      enforce: 'pre',
      configureServer(server) {
        server.middlewares.use('/workspace-harness', (_req, res) => {
          res.setHeader('Content-Type', 'text/html');
          res.end('<div id="root"></div>');
        });
      },
      resolveId(id) {
        if (id === 'virtual:workspace-storage') return '\0workspace-storage';
        if (id === 'virtual:workspace-harness') return '\0workspace-harness';
      },
      load(id) {
        if (id === '\0workspace-storage')
          return `
   const c=window.controls={calls:[],db:new Map(),backups:[],holdList:null}
   export const listProjects=()=>c.holdList?new Promise(resolve=>c.releaseList=()=>{c.holdList=null;resolve([...c.db.values()])}):Promise.resolve([...c.db.values()])
   export const saveProject=(doc,expected)=>new Promise((resolve,reject)=>c.calls.push({doc,expected,ok(){const saved={...doc,revision:expected+1};c.db.set(doc.id,saved);resolve(saved.revision)},fail(){reject(Error('模拟保存失败'))}}))
   export const backupProject=async doc=>{c.backups.push(doc);return null}
   export const deleteProject=async id=>c.db.delete(id)
  `;
        if (id === '\0workspace-harness')
          return `
   import React from 'react';import {createRoot} from 'react-dom/client';import {useWorkspace} from '/src/useWorkspace.ts';import {newProject} from '/src/model.ts';
   window.makeProject=newProject;function App(){window.ws=useWorkspace();return null}createRoot(document.getElementById('root')).render(React.createElement(App))
  `;
      },
      transform(code, id) {
        if (id.replaceAll('\\', '/').endsWith('/src/useWorkspace.ts'))
          return code.replace(
            "from './storage'",
            "from 'virtual:workspace-storage'",
          );
      },
    };
    const server = await createServer({
      plugins: [plugin],
      server: { port: 0, host: '127.0.0.1' },
      logLevel: 'silent',
    });
    await server.listen();
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror', (e) => console.error('PAGE ERROR', e));
      await page.goto(
        'http://127.0.0.1:' +
          server.httpServer.address().port +
          '/workspace-harness',
      );
      await page.evaluate(async () => {
        localStorage.setItem('traceline.initialized', '1');
        document.body.innerHTML = '<div id="root"></div>';
        await import('/@id/__x00__workspace-storage');
        window.controls.holdList = true;
        await import('/@id/__x00__workspace-harness');
      });
      await page.waitForFunction(() => window.controls.releaseList && window.ws);
      await page.evaluate(() => {
        const p = window.makeProject('first');
        p.id = 'same';
        p.updatedAt = 111;
        window.ws.add(p);
        window.controls.releaseList();
      });
      await page.waitForFunction(
        () => window.ws.ready && window.ws.p?.id === 'same' && window.controls.calls.length === 1 && window.ws.saving,
      );
      assert.equal(await page.evaluate(() => window.ws.savedAt), 0);
      await page.evaluate(() =>
        window.ws.add({ ...window.ws.p, name: 'replacement' }),
      );
      assert.equal(await page.evaluate(() => window.controls.calls.length), 1);
      await page.evaluate(() => window.controls.calls[0].ok());
      await page.waitForFunction(
        () =>
          window.controls.calls.length === 2 &&
          window.ws.savedAt === window.controls.calls[0].doc.savedAt,
      );
      assert.deepEqual(
        await page.evaluate(() => ({
          expected: window.controls.calls[1].expected,
          name: window.controls.calls[1].doc.name,
          revision: window.ws.p.revision,
          saving: window.ws.saving,
        })),
        { expected: 1, name: 'replacement', revision: 0, saving: true },
      );
      await page.evaluate(() => {
        window.ws.change((p) => {
          p.name = 'edited while saving';
        });
        window.controls.calls[1].fail();
      });
      await page.waitForFunction(() => !!window.ws.error && !window.ws.saving);
      assert.equal(
        await page.evaluate(() => window.ws.p.name),
        'edited while saving',
      );
      const firstSavedAt = await page.evaluate(
        () => window.controls.calls[0].doc.savedAt,
      );
      assert.ok(firstSavedAt > 111);
      assert.equal(await page.evaluate(() => window.ws.savedAt), firstSavedAt);
      await page.evaluate(() =>
        window.ws.change((p) => {
          p.description = 'latest draft';
        }),
      );
      assert.equal(await page.evaluate(() => window.controls.calls.length), 2);
      await page.evaluate(() => {
        window.ws.retry();
      });
      await page.waitForFunction(() => window.controls.calls.length === 3);
      assert.deepEqual(
        await page.evaluate(() => ({
          expected: window.controls.calls[2].expected,
          name: window.controls.calls[2].doc.name,
          description: window.controls.calls[2].doc.description,
        })),
        {
          expected: 1,
          name: 'edited while saving',
          description: 'latest draft',
        },
      );
      await page.evaluate(() => window.controls.calls[2].ok());
      await page.waitForFunction(
        () =>
          !window.ws.saving && !window.ws.error && window.ws.p.revision === 2,
      );
      assert.equal(
        await page.evaluate(() => window.controls.db.get('same').name),
        'edited while saving',
      );
      assert.equal(
        await page.evaluate(() => window.ws.savedAt),
        await page.evaluate(() => window.controls.calls[2].doc.savedAt),
      );
      await page.evaluate(() =>
        window.ws.change((p) => {
          p.name = 'failed draft';
        }),
      );
      await page.waitForFunction(() => window.controls.calls.length === 4);
      await page.evaluate(() => window.controls.calls[3].fail());
      await page.waitForFunction(() => !!window.ws.error);
      await page.evaluate(() => {
        window.controls.holdList = true;
        window.rescuePromise = window.ws.rescue();
        window.ws.change((p) => {
          p.name = 'newest draft';
        });
        window.controls.releaseList();
      });
      await page.evaluate(() => window.rescuePromise);
      await page.waitForFunction(() => window.controls.calls.length === 5);
      assert.deepEqual(
        await page.evaluate(() => ({
          name: window.controls.calls[4].doc.name,
          expected: window.controls.calls[4].expected,
          original: window.ws.projects.find((p) => p.id === 'same').name,
        })),
        {
          name: 'newest draft（草稿副本）',
          expected: 0,
          original: 'edited while saving',
        },
      );
      assert.equal(await page.evaluate(() => window.ws.savedAt), 0);
      await page.evaluate(() => window.controls.calls[4].ok());
      await page.waitForFunction(() => !window.ws.saving);
      assert.equal(
        await page.evaluate(() => window.ws.p.name),
        'newest draft（草稿副本）',
      );
      await page.evaluate(() =>
        window.ws.add({ ...window.ws.p, name: 'replacement to undo' }),
      );
      await page.waitForFunction(
        () => window.controls.calls.length === 6 && window.ws.undo,
      );
      await page.evaluate(() => window.ws.travel(true));
      assert.equal(
        await page.evaluate(() => window.ws.p.name),
        'newest draft（草稿副本）',
      );
      await page.evaluate(() => window.controls.calls[5].ok());
      await page.waitForFunction(() => window.controls.calls.length === 7);
      await page.evaluate(() => window.controls.calls[6].ok());
      await page.waitForFunction(() => !window.ws.saving);
      assert.equal(
        await page.evaluate(() => window.controls.db.get(window.ws.p.id).name),
        'newest draft（草稿副本）',
      );
    } finally {
      await browser.close();
      await server.close();
    }
  },
);
