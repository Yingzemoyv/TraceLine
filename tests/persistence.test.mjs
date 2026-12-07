import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';

async function openIsolatedPage(page, origin) {
  await page.route('**/__persistence_test__', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>Persistence test</title>',
    }),
  );
  await page.goto(new URL('/__persistence_test__', origin).href);
}

test('attachment integrity, revision transactions, and all export formats', async () => {
  const server = await createServer({
    server: { port: 0, host: '127.0.0.1' },
    logLevel: 'silent',
  });
  await server.listen();
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    await openIsolatedPage(
      page,
      `http://127.0.0.1:${server.httpServer.address().port}/`,
    );
    const result = await page.evaluate(async () => {
      const storage = await import('/src/storage.ts'),
        exp = await import('/src/export.ts');
      const attachment = await storage.createAttachment(
        new File(['hello 世界'], 'proof.txt', { type: 'text/plain' }),
      );
      const p = {
        id: crypto.randomUUID(),
        name: '长标题导出测试',
        description: '说明',
        zone: 'Asia/Shanghai',
        folder: '',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        revision: 0,
        groups: [
          {
            id: 'g',
            title: '分组标题',
            start: 1000000000000,
            end: 1000003600000,
            y: 0,
            height: 100,
            fill: '#eeeeee',
          },
        ],
        events: [
          {
            id: 'e',
            title:
              '一个非常长的标题用于确认导出不截断ABCDEFGHIJKLMNOPQRSTUVWXYZ',
            kind: 'event',
            time: 1000000000000,
            y: 50,
            width: 200,
            height: 90,
            flow: { x: 40, y: 50 },
            fill: '#ffffff',
            border: '#333333',
            ink: '#111111',
            description: '',
            note: '',
            tags: [],
            milestone: true,
            groupId: 'g',
            attachments: [attachment],
          },
        ],
        edges: [],
      };
      p.events.push({
        ...structuredClone(p.events[0]),
        id: 'e2',
        title: '终点',
        time: 1000003600000,
        flow: { x: 350, y: 100 },
        attachments: [],
      });
      p.edges.push({
        id: 'l',
        source: 'e',
        target: 'e2',
        sourceHandle: 'right',
        targetHandle: 'left',
        label: '下一步',
        color: '#333333',
        style: 'step',
      });
      const imported = await storage.importProject(
        new File([JSON.stringify(p)], 'x.json'),
      );
      let badHash = false,
        badRef = false;
      try {
        const bad = structuredClone(p);
        bad.events[0].attachments[0].data = 'YQ==';
        await storage.importProject(
          new File([JSON.stringify(bad)], 'bad.json'),
        );
      } catch {
        badHash = true;
      }
      try {
        const bad = structuredClone(p);
        bad.events[0].groupId = 'absent';
        await storage.importProject(
          new File([JSON.stringify(bad)], 'bad.json'),
        );
      } catch {
        badRef = true;
      }
      const revision = await storage.saveProject(p, 0);
      const outcomes = await Promise.allSettled([
        storage.saveProject({ ...p, name: 'first' }, revision),
        storage.saveProject({ ...p, name: 'second' }, revision),
      ]);
      const hist = await storage.history(p.id),
        current = (await storage.listProjects()).find((x) => x.id === p.id);
      const svg = exp.projectSvg(p, 'timeline'),
        flow = exp.projectSvg(p, 'flow'),
        list = exp.projectSvg(p, 'list'),
        markdown = exp.projectMarkdown(p);
      window.testProject = p;
      return {
        attachment,
        importedId: imported.id,
        importedRevision: imported.revision,
        originalId: p.id,
        badHash,
        badRef,
        success: outcomes.filter((x) => x.status === 'fulfilled').length,
        failed: outcomes.filter((x) => x.status === 'rejected').length,
        history: hist.length,
        currentRevision: current.revision,
        svg,
        flow,
        list,
        markdown,
      };
    });
    assert.equal(result.attachment.size, 12);
    assert.notEqual(result.importedId, result.originalId);
    assert.equal(result.importedRevision, 0);
    assert.equal(result.badHash, true);
    assert.equal(result.badRef, true);
    assert.equal(result.success, 1);
    assert.equal(result.failed, 1);
    assert.equal(result.history, 1);
    assert.equal(result.currentRevision, 2);
    assert.match(result.svg, /分组标题/);
    assert.match(
      result.svg.replace(/<[^>]+>/g, ''),
      /ABCDEFGHIJKLMNOPQRSTUVWXYZ/,
    );
    assert.match(result.markdown, /分组标题/);
    assert.match(result.markdown, /→/);
    assert.match(result.flow, /marker-end/);
    assert.match(result.flow, /下一步/);
    assert.match(result.list, /终点/);
    for (const format of ['svg', 'png', 'pdf', 'md']) {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.evaluate(
          async (f) =>
            (await import('/src/export.ts')).exportProject(
              window.testProject,
              f,
              'timeline',
            ),
          format,
        ),
      ]);
      const data = await readFile(await download.path());
      assert.ok(data.length > 100);
      if (format === 'png') assert.equal(data.subarray(1, 4).toString(), 'PNG');
      if (format === 'pdf')
        assert.equal(data.subarray(0, 4).toString(), '%PDF');
    }
  } finally {
    await browser.close();
    await server.close();
  }
});

import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('bounded history, validation, disk backup, interruption and recovery', async () => {
  const server = await createServer({
    server: { port: 0, host: '127.0.0.1', hmr: false },
    logLevel: 'silent',
  });
  await server.listen();
  const profile = await mkdtemp(join(tmpdir(), 'traceline-test-profile-'));
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const openContext = () =>
    chromium.launchPersistentContext(profile, {
      executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      headless: true,
      acceptDownloads: true,
    });
  let context = await openContext();
  try {
    let page = context.pages()[0] || (await context.newPage());
    await openIsolatedPage(page, url);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(async () => {
        const m = await import('/src/model.ts');
        const s = await import('/src/storage.ts');
        window.sample = m.exampleProject();
        s.downloadJSON(window.sample);
      }),
    ]);
    const exported = await readFile(await download.path());
    const parsed = JSON.parse(exported.toString());
    assert.equal(parsed.format, 'TraceLine');
    assert.equal(parsed.version, 1);
    const validation = await page.evaluate(async (json) => {
      const s = await import('/src/storage.ts');
      const wrapped = JSON.parse(json);
      const good = await s.importProject(new File([json], 'sample.json'));
      const rejects = async (edit) => {
        const value = structuredClone(wrapped);
        edit(value);
        try {
          await s.importProject(new File([JSON.stringify(value)], 'bad.json'));
          return false;
        } catch {
          return true;
        }
      };
      const cases = [];
      cases.push(
        await rejects((v) => (v.version = 99)),
        await rejects((v) => (v.format = 'other')),
        await rejects((v) => (v.project.zone = 'No/Such_Zone')),
        await rejects((v) => (v.project.events[0].time = 1e100)),
        await rejects((v) => (v.project.events[0].width = -1)),
        await rejects((v) => (v.project.revision = -1)),
        await rejects((v) => (v.project.edges[0].id = v.project.events[0].id)),
      );
      const attachment = await s.createAttachment(
        new File([new Uint8Array(2 * 1024 * 1024).fill(42)], 'large.bin'),
      );
      good.events[0].attachments.push(attachment);
      good.events[0].anchor = {cardLeftTime: good.events[0].time + 90 * 60000, y: 155};
      let rev = await s.saveProject(good, 0);
      for (let i = 0; i < 15; i++) {
        good.name = `version ${i}`;
        rev = await s.saveProject(good, rev);
      }
      const history = await s.history(good.id);
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open('traceline');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const req = (r) =>
        new Promise((resolve, reject) => {
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => reject(r.error);
        });
      let tx = db.transaction(['history', 'historyAssets']);
      const rows = await req(tx.objectStore('history').getAll()),
        assets = await req(tx.objectStore('historyAssets').getAll());
      const compact = rows.every((row) =>
        row.project.events.every((e) =>
          e.attachments.every((a) => a.data === ''),
        ),
      );
      const dir = await navigator.storage.getDirectory();
      tx = db.transaction('settings', 'readwrite');
      tx.objectStore('settings').put(dir, 'backup');
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      const backupAt = await s.backupProject(good);
      let file;
      for await (const [name, handle] of dir.entries())
        if (name.endsWith('.json')) file = await handle.getFile();
      const restored = await s.importProject(file);
      window.savedProject = good;
      window.savedRevision = rev;
      db.close();
      return {
        cases,
        historyLength: history.length,
        sameAnchor: [restored, ...history.map(h => h.project)].every(doc =>
          doc.events[0].time === good.events[0].time &&
          doc.events[0].anchor.cardLeftTime === good.events[0].anchor.cardLeftTime &&
          doc.events[0].anchor.y === 155
        ),
        sameData: history.every(
          (h) => h.project.events[0].attachments[0].data === attachment.data,
        ),
        compact,
        assetCount: assets.length,
        backupAt,
        restoredName: restored.name,
        restoredAttachment: restored.events[0].attachments[0].sha256,
        sha: attachment.sha256,
        dirName: dir.name,
      };
    }, exported.toString());
    assert.ok(validation.cases.every(Boolean));
    assert.equal(validation.historyLength, 10);
    assert.equal(validation.sameData, true);
    assert.equal(validation.sameAnchor, true);
    assert.equal(validation.compact, true);
    assert.equal(validation.assetCount, 1);
    assert.ok(validation.backupAt);
    assert.equal(validation.restoredName, 'version 14');
    assert.equal(validation.restoredAttachment, validation.sha);
    await context.close();
    context = await openContext();
    page = context.pages()[0] || (await context.newPage());
    await openIsolatedPage(page, url);
    const resumed = await page.evaluate(async () => {
      const s = await import('/src/storage.ts'),
        projects = await s.listProjects(),
        p = projects.find((x) => x.name === 'version 14'),
        name = await s.backupInfo();
      const at = await s.backupProject(p);
      const dir = await navigator.storage.getDirectory();
      let count = 0;
      for await (const [name] of dir.entries())
        if (name.endsWith('.json')) count++;
      const proto = Object.getPrototypeOf(dir),
        originalQuery = proto.queryPermission,
        originalRequest = proto.requestPermission;
      let attempts = 0;
      proto.queryPermission = async () => 'prompt';
      proto.requestPermission = async () => {
        attempts++;
        return 'granted';
      };
      await s.backupProject(p);
      proto.requestPermission = async () => 'denied';
      let denied = false;
      try {
        await s.backupProject(p);
      } catch {
        denied = true;
      }
      if (originalQuery) proto.queryPermission = originalQuery;
      else delete proto.queryPermission;
      if (originalRequest) proto.requestPermission = originalRequest;
      else delete proto.requestPermission;
      const file = await dir.getFileHandle('interruption-test', {
          create: true,
        }),
        fproto = Object.getPrototypeOf(file),
        original = fproto.createWritable;
      let aborted = false;
      fproto.createWritable = async function (...args) {
        const writer = await original.apply(this, args);
        return {
          write: async (data) => {
            await writer.write(data);
            throw new Error('interrupted');
          },
          close: () => writer.close(),
          abort: async () => {
            aborted = true;
            await writer.abort();
          },
        };
      };
      let interrupted = false;
      try {
        await s.backupProject(p);
      } catch {
        interrupted = true;
      } finally {
        fproto.createWritable = original;
      }
      await s.deleteProject(p.id, p.revision);
      const hist = await s.history(p.id);
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open('traceline');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const tx = db.transaction('historyAssets'),
        req = tx
          .objectStore('historyAssets')
          .index('projectId')
          .getAllKeys(p.id);
      const keys = await new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return {
        name,
        at,
        count,
        attempts,
        denied,
        interrupted,
        aborted,
        remainingHistory: hist.length,
        remainingAssets: keys.length,
      };
    });
    assert.equal(resumed.name, validation.dirName);
    assert.ok(resumed.at);
    assert.equal(resumed.count, 2);
    assert.equal(resumed.attempts, 1);
    assert.equal(resumed.denied, true);
    assert.equal(resumed.interrupted, true);
    assert.equal(resumed.aborted, true);
    assert.equal(resumed.remainingHistory, 0);
    assert.equal(resumed.remainingAssets, 0);
    console.log(`Isolated Chrome profile: ${profile} (retained)`);
  } finally {
    await context.close();
    await server.close();
  }
});

test('large PDF contains multiple pages', async () => {
  const server = await createServer({
    server: { port: 0, host: '127.0.0.1', hmr: false },
    logLevel: 'silent',
  });
  await server.listen();
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    await openIsolatedPage(
      page,
      `http://127.0.0.1:${server.httpServer.address().port}/`,
    );
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(async () => {
        const m = await import('/src/model.ts'),
          ex = await import('/src/export.ts');
        const p = m.exampleProject();
        p.events = Array.from({ length: 35 }, (_, i) => ({
          ...structuredClone(p.events[0]),
          id: `long-${i}`,
          title: `长事件 ${i}`,
        }));
        p.edges = [];
        await ex.exportProject(p, 'pdf', 'list');
      }),
    ]);
    const pdf = (await readFile(await download.path())).toString('latin1'),
      count = (pdf.match(/\/Type\s*\/Page\b/g) || []).length;
    assert.ok(count > 1, `PDF pages: ${count}`);
  } finally {
    await browser.close();
    await server.close();
  }
});

test('version 1 database upgrades while preserving history attachments', async () => {
  const server = await createServer({
    server: { port: 0, host: '127.0.0.1', hmr: false },
    logLevel: 'silent',
  });
  await server.listen();
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  try {
    const page = await browser.newPage();
    await openIsolatedPage(
      page,
      `http://127.0.0.1:${server.httpServer.address().port}/`,
    );
    const output = await page.evaluate(async () => {
      const m = await import('/src/model.ts'),
        s = await import('/src/storage.ts'),
        p = m.exampleProject(),
        a = await s.createAttachment(new File(['legacy'], 'legacy.txt'));
      p.events[0].attachments.push(a);
      p.revision = 1;
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open('traceline', 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore('projects', { keyPath: 'id' });
          r.result
            .createObjectStore('history', {
              keyPath: 'key',
              autoIncrement: true,
            })
            .createIndex('projectId', 'projectId');
          r.result.createObjectStore('settings');
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['projects', 'history'], 'readwrite');
        tx.objectStore('projects').put(p);
        tx.objectStore('history').add({
          projectId: p.id,
          at: Date.now(),
          project: p,
        });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      const before = await s.history(p.id);
      await s.saveProject(p, 1);
      const after = await s.history(p.id);
      return {
        before: before.length,
        after: after.length,
        contents: after.map((x) => x.project.events[0].attachments[0].data),
        expected: a.data,
      };
    });
    assert.equal(output.before, 1);
    assert.equal(output.after, 2);
    assert.deepEqual(output.contents, [output.expected, output.expected]);
  } finally {
    await browser.close();
    await server.close();
  }
});
