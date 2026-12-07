import { readProjectRouting } from "./routing";
import type { Attachment, Project } from "./model";

const DB = "traceline",
  VERSION = 2;
const HISTORY_LIMIT = 10;
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        req.result.createObjectStore("projects", { keyPath: "id" });
        req.result
          .createObjectStore("history", { keyPath: "key", autoIncrement: true })
          .createIndex("projectId", "projectId");
        req.result.createObjectStore("settings");
      }
      req.result
        .createObjectStore("historyAssets", { keyPath: "key" })
        .createIndex("projectId", "projectId");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () =>
      reject(tx.error || new Error("数据库事务失败"));
  });
}
export async function listProjects(): Promise<Project[]> {
  const d = await db();
  try {
    const tx = d.transaction("projects");
    return await result(tx.objectStore("projects").getAll());
  } finally {
    d.close();
  }
}
export async function saveProject(
  p: Project,
  expectedRevision: number,
): Promise<number> {
  const d = await db();
  try {
    const tx = d.transaction(
        ["projects", "history", "historyAssets"],
        "readwrite",
      ),
      finished = done(tx),
      store = tx.objectStore("projects");
    let conflict = false;
    const get = store.get(p.id);
    get.onsuccess = () => {
      const old = get.result as Project | undefined;
      if (
        (old?.revision ?? 0) !== expectedRevision ||
        (!old && expectedRevision !== 0)
      ) {
        conflict = true;
        tx.abort();
        return;
      }
      if (old) {
        const histories = tx.objectStore("history"),
          assets = tx.objectStore("historyAssets");
        const snapshot = structuredClone(old),
          newAssets = new Map<string, string>();
        for (const event of snapshot.events)
          for (const attachment of event.attachments) {
            newAssets.set(attachment.sha256, attachment.data);
            attachment.data = "";
          }
        histories.add({ projectId: p.id, at: Date.now(), project: snapshot });
        const rowsReq = histories.index("projectId").getAll(p.id);
        rowsReq.onsuccess = () => {
          const rows = rowsReq.result;
          for (const row of rows.slice(
            0,
            Math.max(0, rows.length - HISTORY_LIMIT),
          ))
            histories.delete(row.key);
          const kept = rows.slice(-HISTORY_LIMIT),
            assetsReq = assets.index("projectId").getAllKeys(p.id);
          assetsReq.onsuccess = () => {
            const present = new Set<string>(assetsReq.result as string[]),
              used = new Set<string>();
            for (const row of kept) {
              let changed = false;
              for (const event of row.project.events)
                for (const attachment of event.attachments) {
                  const key = `${p.id}:${attachment.sha256}`;
                  used.add(key);
                  if (!present.has(key)) {
                    const content =
                      attachment.data || newAssets.get(attachment.sha256);
                    if (content === undefined && attachment.size !== 0) {
                      tx.abort();
                      return;
                    }
                    assets.put({ key, projectId: p.id, data: content ?? "" });
                    present.add(key);
                  }
                  if (attachment.data !== "") {
                    attachment.data = "";
                    changed = true;
                  }
                }
              if (changed) histories.put(row);
            }
            for (const key of assetsReq.result)
              if (!used.has(String(key))) assets.delete(key);
          };
        };
      }
      store.put({ ...p, revision: expectedRevision + 1 });
    };
    try {
      await finished;
    } catch (e) {
      if (conflict) throw new Error("项目已被其他窗口修改，请重新加载后再保存");
      throw e;
    }
    return expectedRevision + 1;
  } finally {
    d.close();
  }
}
export async function deleteProject(
  id: string,
  expectedRevision: number,
): Promise<void> {
  const d = await db();
  try {
    const tx = d.transaction(
        ["projects", "history", "historyAssets"],
        "readwrite",
      ),
      finished = done(tx),
      store = tx.objectStore("projects");
    let conflict = false;
    const get = store.get(id);
    get.onsuccess = () => {
      const old = get.result as Project | undefined;
      if (!old || old.revision !== expectedRevision) {
        conflict = true;
        tx.abort();
        return;
      }
      store.delete(id);
      for (const name of ["history", "historyAssets"]) {
        const target = tx.objectStore(name),
          keys = target.index("projectId").getAllKeys(id);
        keys.onsuccess = () => {
          for (const key of keys.result) target.delete(key);
        };
      }
    };
    try {
      await finished;
    } catch (e) {
      if (conflict) throw new Error("项目已被其他窗口修改或删除");
      throw e;
    }
  } finally {
    d.close();
  }
}
export async function history(
  id: string,
): Promise<{ at: number; project: Project }[]> {
  const d = await db();
  try {
    const tx = d.transaction(["history", "historyAssets"]),
      rowsReq = tx.objectStore("history").index("projectId").getAll(id),
      assetsReq = tx.objectStore("historyAssets").index("projectId").getAll(id);
    const [rows, assets] = await Promise.all([
      result(rowsReq),
      result(assetsReq),
    ]);
    const data = new Map<string, string>(
      assets.map((a: any) => [a.key, a.data]),
    );
    for (const row of rows)
      for (const event of row.project.events)
        for (const attachment of event.attachments) {
          const stored = data.get(`${id}:${attachment.sha256}`);
          if (stored !== undefined) attachment.data = stored;
          else if (!attachment.data && attachment.size)
            throw new Error("历史附件缺失");
        }
    return rows.map(({ at, project }) => ({ at, project })).reverse();
  } finally {
    d.close();
  }
}
function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768)
    s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}
function decodeBase64(data: string): Uint8Array {
  const s = atob(data);
  const bytes = Uint8Array.from(s, (c) => c.charCodeAt(0));
  if (bytesToBase64(bytes) !== data) throw new Error("附件 base64 格式无效");
  return bytes;
}
async function digest(bytes: Uint8Array): Promise<string> {
  const data = new Uint8Array(bytes).buffer;
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function createAttachment(file: File): Promise<Attachment> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    id: crypto.randomUUID(),
    name: file.name,
    type: file.type,
    size: bytes.length,
    sha256: await digest(bytes),
    data: bytesToBase64(bytes),
  };
}
const isObject = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
const num = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const validTime = (v: unknown): v is number =>
  num(v) && Number.isSafeInteger(v) && Math.abs(v) <= 8640000000000000;
const validZone = (v: string): boolean => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return true;
  } catch {
    return false;
  }
};
const fail = (): never => {
  throw new Error("项目文件格式或引用无效");
};
export async function importProject(file: File): Promise<Project> {
  let p: any;
  try {
    p = JSON.parse(await file.text());
  } catch {
    throw new Error("无法读取项目 JSON");
  }
  if (isObject(p) && ("format" in p || "version" in p || "project" in p)) {
    if (p.format !== "TraceLine" || p.version !== 1 || !isObject(p.project))
      throw new Error("不支持的项目文件版本");
    p = p.project;
  }
  if (
    !isObject(p) ||
    ![p.id, p.name, p.description, p.zone, p.folder].every(str) ||
    ![p.createdAt, p.updatedAt].every(validTime) ||
    !Number.isSafeInteger(p.revision) ||
    p.revision < 0 ||
    !p.id ||
    !validZone(p.zone) ||
    !Array.isArray(p.events) ||
    !Array.isArray(p.groups) ||
    !Array.isArray(p.edges)
  )
    fail();
  const eventIds = new Set<string>(),
    groupIds = new Set<string>(),
    allIds = new Set<string>([p.id]);
  for (const g of p.groups) {
    if (
      !isObject(g) ||
      ![g.id, g.title, g.fill].every(str) ||
      !g.id ||
      allIds.has(g.id) ||
      !validTime(g.start) ||
      !num(g.y) ||
      !num(g.height) ||
      g.height <= 0 ||
      !(g.end === null || (validTime(g.end) && g.end >= g.start))
    )
      fail();
    groupIds.add(g.id);
    allIds.add(g.id);
  }
  for (const e of p.events) {
    if (
      !isObject(e) ||
      ![e.id, e.title, e.fill, e.border, e.ink, e.description, e.note].every(
        str,
      ) ||
      !e.id ||
      allIds.has(e.id) ||
      !["event", "decision"].includes(e.kind) ||
      !validTime(e.time) ||
      !(e.anchor === undefined || (isObject(e.anchor) && validTime(e.anchor.cardLeftTime) && num(e.anchor.y))) ||
      ![e.y, e.width, e.height].every(num) ||
      e.width <= 0 ||
      e.height <= 0 ||
      !isObject(e.flow) ||
      !num(e.flow.x) ||
      !num(e.flow.y) ||
      !Array.isArray(e.tags) ||
      !e.tags.every(str) ||
      typeof e.milestone !== "boolean" ||
      !(e.groupId === null || (str(e.groupId) && groupIds.has(e.groupId))) ||
      !Array.isArray(e.attachments)
    )
      fail();
    if (e.notesLayout !== undefined && (!isObject(e.notesLayout) ||
      !Object.entries(e.notesLayout).every(([view, pos]) =>
        ["timeline", "flow"].includes(view) && isObject(pos) &&
        typeof pos.open === "boolean" && num(pos.x) && num(pos.y))))
      throw new Error("便笺布局无效");
    eventIds.add(e.id);
    allIds.add(e.id);
    for (const a of e.attachments) {
      if (
        !isObject(a) ||
        ![a.id, a.name, a.type, a.sha256, a.data].every(str) ||
        !a.id ||
        allIds.has(a.id) ||
        !Number.isSafeInteger(a.size) ||
        a.size < 0 ||
        !/^[0-9a-f]{64}$/.test(a.sha256)
      )
        fail();
      allIds.add(a.id);
      let bytes: Uint8Array;
      try {
        bytes = decodeBase64(a.data);
      } catch {
        throw new Error("附件内容编码无效");
      }
      if (bytes.length !== a.size || (await digest(bytes)) !== a.sha256)
        throw new Error(`附件校验失败：${a.name}`);
    }
  }
  for (const l of p.edges) {
    if (
      !isObject(l) ||
      ![
        l.id,
        l.source,
        l.target,
        l.sourceHandle,
        l.targetHandle,
        l.label,
        l.color,
      ].every(str) ||
      !l.id ||
      allIds.has(l.id) ||
      !eventIds.has(l.source) ||
      !eventIds.has(l.target) ||
      !["step", "straight", "smooth"].includes(l.style)
    )
      fail();
    allIds.add(l.id);
  }
  const routing = readProjectRouting(p.routing, p.edges);
  return { ...p, routing, id: crypto.randomUUID(), revision: 0 };
}
const serialize = (p: Project) =>
  JSON.stringify({ format: "TraceLine", version: 1, project: p }, null, 2);
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function downloadJSON(p: Project): void {
  download(
    new Blob([serialize(p)], { type: "application/json" }),
    `${p.name || "TraceLine"}.json`,
  );
}
type Directory = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: "readwrite" }) => Promise<PermissionState>;
};
async function directory(): Promise<Directory | undefined> {
  const d = await db();
  try {
    return await result(
      d.transaction("settings").objectStore("settings").get("backup"),
    );
  } finally {
    d.close();
  }
}
export async function chooseBackupDirectory(): Promise<void> {
  const picker = (window as any).showDirectoryPicker;
  if (!picker) throw new Error("当前浏览器不支持选择备份目录");
  const handle = await picker.call(window, { mode: "readwrite" });
  const d = await db();
  try {
    const tx = d.transaction("settings", "readwrite"),
      finished = done(tx);
    tx.objectStore("settings").put(handle, "backup");
    await finished;
  } finally {
    d.close();
  }
}
export async function backupInfo(): Promise<string | null> {
  return (await directory())?.name ?? null;
}
export async function backupProject(p: Project): Promise<number | null> {
  const dir = await directory();
  if (!dir) return null;
  if (
    dir.queryPermission &&
    (await dir.queryPermission({ mode: "readwrite" })) !== "granted" &&
    (!dir.requestPermission ||
      (await dir.requestPermission({ mode: "readwrite" })) !== "granted")
  )
    throw new Error("备份目录没有写入权限");
  const at = Date.now();
  const name = `${p.id}-${at}-${crypto.randomUUID()}.json`;
  const handle = await dir.getFileHandle(name, { create: true });
  const writer = await handle.createWritable();
  try {
    await writer.write(serialize(p));
    await writer.close();
  } catch (e) {
    await writer.abort().catch(() => {});
    throw e;
  }
  return at;
}
