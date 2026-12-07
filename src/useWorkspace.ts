import { useEffect, useRef, useState } from 'react';
import { produce } from 'immer';
import { acceptProjectRoutes } from './routing';

import {
  backupProject,
  deleteProject,
  listProjects,
  saveProject,
} from './storage';
import { exampleProject, uid, type Edit, type Project } from './model';

const withRoutes = (doc: Project) => produce(doc, acceptProjectRoutes);

function routeInputsChanged(before: Project, after: Project) {
  if (before.routing !== after.routing || before.edges !== after.edges ||
      before.events.length !== after.events.length) return true;
  if (before.events === after.events) return false;
  return after.events.some((event, i) => {
    const previous = before.events[i];
    return event !== previous && (
      event.id !== previous.id || event.kind !== previous.kind ||
      event.title !== previous.title || event.y !== previous.y ||
      event.width !== previous.width || event.height !== previous.height ||
      event.flow !== previous.flow ||
      (event.anchor?.cardLeftTime ?? event.time) !== (previous.anchor?.cardLeftTime ?? previous.time)
    );
  });
}

type State = {
  doc: Project;
  revision: number;
  savedAt: number;
  pending: boolean;
  writing: boolean;
  error: string;
  undo: Project[];
  redo: Project[];
};
const row = (doc: Project, savedAt = doc.savedAt ?? doc.updatedAt): State => ({
  doc: withRoutes(doc),
  revision: doc.revision,
  savedAt,
  pending: false,
  writing: false,
  error: '',
  undo: [],
  redo: [],
});
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export function useWorkspace() {
  const entries = useRef(new Map<string, State>()).current;
  const [, tick] = useState(0),
    refresh = () => tick((x) => x + 1);
  const [active, setActive] = useState(
    localStorage.getItem('traceline.active') || '',
  );
  const activeId = useRef(active);
  const [ready, setReady] = useState(false),
    [fatal, setFatal] = useState('');
  const [notice, setNotice] = useState('');
  const [backupAt, setBackupAt] = useState<Record<string, number>>(() =>
    JSON.parse(localStorage.getItem('traceline.backups') || '{}'),
  );
  const channel = useRef<BroadcastChannel | null>(null);
  const backups = useRef(new Map<string, Project>()).current;
  const backing = useRef(false);
  function select(id: string) {
    activeId.current = id;
    setActive(id);
    localStorage.setItem('traceline.active', id);
  }
  function markBackup(id: string, at: number) {
    setBackupAt((old) => {
      const next = { ...old, [id]: at };
      localStorage.setItem('traceline.backups', JSON.stringify(next));
      return next;
    });
  }
  async function drainBackups() {
    if (backing.current) return;
    backing.current = true;
    try {
      while (backups.size) {
        const [id, doc] = backups.entries().next().value!;
        backups.delete(id);
        try {
          const at = await backupProject(doc);
          if (at) markBackup(id, at);
        } catch (err) {
          setNotice('磁盘备份失败：' + message(err));
        }
      }
    } finally {
      backing.current = false;
    }
  }
  async function flush(state: State) {
    if (state.writing) return;
    state.writing = true;
    state.error = '';
    refresh();
    try {
      while (state.pending) {
        state.pending = false;
        const doc = state.doc;
        const snapshot = {
          ...doc,
          savedAt: Date.now(),
          revision: state.revision,
        };
        const rev = await saveProject(snapshot, state.revision);
        state.revision = rev;
        state.savedAt = snapshot.savedAt;
        const committed = { ...snapshot, revision: rev };
        if (state.doc === doc) state.doc = committed;
        refresh();
        channel.current?.postMessage({ id: doc.id, revision: rev });
        backups.set(doc.id, committed);
        void drainBackups();
      }
    } catch (err) {
      state.pending = true;
      state.error = message(err);
    } finally {
      state.writing = false;
      refresh();
    }
  }
  function add(doc: Project) {
    const existing = entries.get(doc.id);
    const state = existing ?? row(doc, 0);
    if (existing && existing.doc !== doc) {
      state.undo = [...state.undo.slice(-49), state.doc];
      state.redo = [];
    }
    if (existing) state.doc = withRoutes(doc);
    state.pending = true;
    entries.set(doc.id, state);
    select(doc.id);
    if (!state.error) void flush(state);
    refresh();
  }
  function change(edit: Edit, id = active) {
    const state = entries.get(id);
    if (!state) return;
    const before = state.doc;
    const after = produce(before, edit);
    if (after === before) return;
    state.undo = [...state.undo.slice(-49), before];
    state.redo = [];
    const doc = routeInputsChanged(before, after) ? withRoutes(after) : after;
    state.doc = { ...doc, updatedAt: Date.now() };
    state.pending = true;
    if (!state.error) void flush(state);
    refresh();
  }
  function travel(back: boolean) {
    const state = entries.get(active);
    if (!state) return;
    const from = back ? state.undo : state.redo,
      to = back ? state.redo : state.undo;
    const next = from.pop();
    if (!next) return;
    to.push(state.doc);
    state.doc = {
      ...next,
      revision: state.doc.revision,
      updatedAt: Date.now(),
    };
    state.pending = true;
    if (!state.error) void flush(state);
    refresh();
  }
  async function remove(id: string) {
    const state = entries.get(id);
    if (!state) return;
    if (state.pending || state.writing)
      throw Error('请等待保存完成，或先恢复未保存的草稿。');
    await deleteProject(id, state.revision);
    entries.delete(id);
    channel.current?.postMessage({ id, removed: true });
    if (id === active) select(entries.keys().next().value || '');
    refresh();
  }
  async function rescue() {
    const state = entries.get(active);
    if (!state) return;
    if (state.writing) throw Error('请等待保存完成后再另存草稿。');
    const id = active,
      latest = (await listProjects()).find((p) => p.id === id);
    if (entries.get(id) !== state || state.writing)
      throw Error('保存状态已变化，请重试另存草稿。');
    const copy = {
      ...state.doc,
      id: uid(),
      revision: 0,
      name: state.doc.name + '（草稿副本）',
    };
    if (latest) entries.set(id, row(latest));
    else entries.delete(id);
    add(copy);
  }
  useEffect(() => {
    const bus = new BroadcastChannel('traceline.changes');
    channel.current = bus;
    bus.onmessage = async ({ data }) => {
      try {
        const docs = await listProjects(),
          latest = docs.find((p) => p.id === data.id),
          state = entries.get(data.id);
        if (state?.pending || state?.writing) return;
        if (latest && latest.revision !== (state?.revision ?? -1))
          entries.set(latest.id, row(latest));
        if (!latest && data.removed) entries.delete(data.id);
        refresh();
      } catch (err) {
        setNotice(message(err));
      }
    };
    void (async () => {
      let docs = await listProjects();
      if (!docs.length && !entries.size && !localStorage.getItem('traceline.initialized')) {
        const demo = exampleProject();
        demo.id = 'traceline-starter';
        try {
          await saveProject(demo, 0);
        } catch (err) {
          if (!(await listProjects()).length) throw err;
        }
        docs = await listProjects();
      }
      localStorage.setItem('traceline.initialized', '1');
      for (const p of docs) if (!entries.has(p.id)) entries.set(p.id, row(p));
      if (!entries.has(activeId.current)) select(docs[0]?.id || '');
      setReady(true);
    })().catch((err) => setFatal(message(err)));
    const unload = (e: BeforeUnloadEvent) => {
      if ([...entries.values()].some((s) => s.pending || s.writing)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', unload);
    return () => {
      bus.close();
      window.removeEventListener('beforeunload', unload);
    };
  }, []);
  const state = entries.get(active);
  return {
    projects: [...entries.values()].map((s) => s.doc),
    p: state?.doc,
    active,
    ready,
    fatal,
    select,
    add,
    change,
    travel,
    remove,
    rescue,
    undo: !!state?.undo.length,
    redo: !!state?.redo.length,
    saving: !!state?.writing,
    error: state?.error || '',
    retry: () => state && flush(state),
    notice,
    setNotice,
    savedAt: state?.savedAt,
    backupAt: backupAt[active],
    markBackup,
  };
}
