import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  CalendarClock,
  ChartNoAxesColumn,
  CheckCheck,
  ChevronRight,
  CircleHelp,
  Clock3,
  Diamond,
  Ellipsis,
  FolderOpen,
  Frame,
  GitFork,
  History,
  List,
  Maximize,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  Square,
  Undo2,
  Waypoints,
  X,
} from 'lucide-react';
import Canvas, { type CanvasAPI } from './Canvas';
import Sidebar from './Sidebar';
import Inspector from './Inspector';
import ProjectDialogs, { type Modal } from './ProjectDialogs';
import RecordList from './RecordList';
import { useWorkspace } from './useWorkspace';
import {
  backupInfo,
  backupProject,
  chooseBackupDirectory,
  downloadJSON,
  history,
  importProject,
} from './storage';
import { exportProject } from './export';
import {
  newEvent,
  removeItems,
  uid,
  type Project,
  type View,
  type Kind,
  type Point,
  type EventItem,
  type Group,
  type Link,
} from './model';
import { pasteManualRouting, resetEdgeRouting, type ProjectRouting } from './routing';
import { toX } from './time';
import { fitGroups, toggleAnchor } from './layout';

type Menu = {
  type: 'node' | 'add' | 'project' | 'data';
  x: number;
  y: number;
  id?: string;
  time?: number;
  worldY?: number;
};
export default function App() {
  const ws = useWorkspace(),
    { p } = ws;
  const [selection, setSelection] = useState<string[]>([]),
    [tab, setTab] = useState<'info' | 'note'>('info'),
    [view, setView] = useState<View>('timeline');
  const [modal, setModal] = useState<Modal | null>(null),
    [menu, setMenu] = useState<Menu | null>(null),
    [dir, setDir] = useState<string | null>(null),
    [versions, setVersions] = useState<{ at: number; project: Project }[]>([]);
  const [folderNames, setFolderNames] = useState<string[]>(
    JSON.parse(localStorage.getItem('traceline.folders') || '[]'),
  );
  const [panel, setPanel] = useState(false);
  const api = useRef<CanvasAPI | null>(null),
    picker = useRef<HTMLInputElement>(null),
    clip = useRef<{
      events: EventItem[];
      groups: Group[];
      edges: Link[];
      routing?: ProjectRouting;
    } | null>(null);
  const folders = [
    ...new Set(
      [...folderNames, ...ws.projects.map((p) => p.folder)].filter(Boolean),
    ),
  ];
  const viewKey = 'traceline.view.' + ws.active;
  useEffect(() => {
    const v = localStorage.getItem(viewKey);
    setView(v === 'list' || v === 'flow' ? v : 'timeline');
    setSelection([]);
    setPanel(false);
    setMenu(null);
  }, [viewKey]);
  useEffect(() => {
    void backupInfo()
      .then(setDir)
      .catch((e) => ws.setNotice(String(e)));
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.menu')) setMenu(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
  const guarded = async (fn: () => unknown | Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError'))
        ws.setNotice(err instanceof Error ? err.message : String(err));
    }
  };
  const switchView = (v: View) => {
    setView(v);
    localStorage.setItem(viewKey, v);
    setMenu(null);
  };
  function inspect(id: string, t: 'info' | 'note' = 'info') {
    setSelection([id]);
    setTab(t);
    setPanel(true);
  }
  function select(ids: string[]) {
    setSelection(ids);
    setPanel(ids.length === 1);
    setTab('info');
  }
  const center = () => api.current?.center() || { time: Date.now(), y: 140 };
  function create(
    kind: Kind,
    time = center().time,
    y = center().y,
    flow?: Point,
  ) {
    if (!p) return;
    if (view === 'flow' && kind === 'group') {
      const members = p.events.filter((e) => selection.includes(e.id));
      time = members.length ? Math.min(...members.map((e) => e.time)) : Date.now();
      y = members.length ? Math.min(...members.map((e) => e.y)) : 140;
      switchView('timeline');
    }
    let id: string;
    if (kind === 'group') {
      id = uid();
      ws.change((d) => {
        d.groups.push({
          id: id!,
          title: '新分组',
          start: Math.round(time / 60000) * 60000,
          end: null,
          y: y - 30,
          height: 200,
          fill: '#b5c6ee',
        });
        d.events.forEach((e) => {
          if (selection.includes(e.id)) e.groupId = id!;
        });
        fitGroups(d, [id]);
      });
    } else {
      const pos = flow || {
        x: view === 'flow' ? toX(time) : p.events.reduce(
          (right, event) => Math.max(right, event.flow.x + event.width + 60), 0,
        ),
        y,
      };
      if (view === 'flow') time = Date.now();
      while (
        p.events.some(
          (e) => Math.abs(e.time - time) < 60001 && Math.abs(e.y - y) < 80,
        )
      )
        y += 100;
      const e = newEvent(kind, time, y, pos);
      id = e.id;
      ws.change((d) => {
        d.events.push(e);
      });
    }
    inspect(id!);
    setMenu(null);
  }
  function del(ids = selection) {
    if (!ids.length) return;
    ws.change((d) => removeItems(d, ids));
    setSelection([]);
    setPanel(false);
  }
  function copy(ids = selection) {
    if (!p) return;
    const groups = p.groups.filter((g) => ids.includes(g.id)),
      events = p.events.filter(
        (e) => ids.includes(e.id) || groups.some((g) => g.id === e.groupId),
      ),
      set = new Set(events.map((e) => e.id));
    clip.current = structuredClone({
      groups,
      events,
      routing: p.routing,
      edges: p.edges.filter((e) => set.has(e.source) && set.has(e.target)),
    });
  }
  function paste() {
    const c = clip.current;
    if (!c || !p) return;
    const map = new Map([...c.events, ...c.groups].map((e) => [e.id, uid()]));
    const edgeIds = new Map(c.edges.map(e => [e.id, uid()]));
    const offsets = { timeline: { x: 0, y: 85 }, flow: { x: 45, y: 75 } };
    ws.change((d) => {
      c.groups.forEach((g) =>
        d.groups.push({ ...g, id: map.get(g.id)!, y: g.y + 45 }),
      );
      c.events.forEach((e) =>
        d.events.push({
          ...e,
          id: map.get(e.id)!,
          y: e.y + 85,
          anchor: e.anchor ? { ...e.anchor, y: e.anchor.y + 85 } : undefined,
          flow: { x: e.flow.x + 45, y: e.flow.y + 75 },
          groupId: (e.groupId && map.get(e.groupId)) || null,
          notesLayout: e.notesLayout && Object.fromEntries(
            (['timeline', 'flow'] as const).flatMap(view => {
              const note = e.notesLayout?.[view];
              return note ? [[view, { ...note, x: note.x + offsets[view].x, y: note.y + offsets[view].y }]] : [];
            }),
          ),
          attachments: e.attachments.map((a) => ({ ...a, id: uid() })),
        }),
      );
      fitGroups(d, c.groups.map((g) => map.get(g.id)!));
      c.edges.forEach((e) =>
        d.edges.push({
          ...e,
          id: edgeIds.get(e.id)!,
          source: map.get(e.source)!,
          target: map.get(e.target)!,
        }),
      );
      pasteManualRouting(d, c.routing, edgeIds, offsets);
    });
    setSelection([...map.values()]);
    setPanel(false);
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        e.isComposing ||
        modal ||
        target.closest('input,textarea,select,[contenteditable="true"]')
      )
        return;
      const mod = e.ctrlKey || e.metaKey,
        k = e.key.toLowerCase();
      if (k === 'escape') {
        setMenu(null);
        setSelection([]);
        setPanel(false);
        return;
      }
      if (!p) return;
      if (mod && k === 'z') ws.travel(!e.shiftKey);
      else if (mod && k === 'y') ws.travel(false);
      else if (mod && k === 'c' && selection.length) copy();
      else if (mod && k === 'v' && clip.current) paste();
      else if (!mod && k === 'delete') del();
      else if (!mod && k === 'n') create('event');
      else if (!mod && k === 'd') create('decision');
      else if (!mod && k === 'f') api.current?.fit();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const openMenu = (type: Menu['type'], e: React.MouseEvent, id?: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ type, id, x: r.left, y: r.bottom + 5 });
  };
  const openHistory = () =>
    guarded(async () => {
      if (p) {
        setVersions(
          (await history(p.id)).sort(
            (a, b) => b.project.revision - a.project.revision,
          ),
        );
        setModal({ type: 'history' });
      }
    });
  const chooseDir = () =>
    guarded(async () => {
      await chooseBackupDirectory();
      setDir(await backupInfo());
      if (p) {
        const at = await backupProject(p);
        if (at) ws.markBackup(p.id, at);
      }
      ws.setNotice('备份目录已连接');
    });
  const go = (t: number, id?: string) => {
    switchView('timeline');
    if (id) inspect(id);
    window.setTimeout(() => api.current?.locate(t, id), 140);
  };
  const menuAction = (name: string, action: () => void) => (
    <button
      key={name}
      onClick={() => {
        setMenu(null);
        action();
      }}
    >
      {name}
    </button>
  );
  const sel = selection[0];
  return (
    <div className="app-shell">
      <Sidebar
        projects={ws.projects}
        active={ws.active}
        folders={folders}
        choose={ws.select}
        add={() => setModal({ type: 'project' })}
        newFolder={() => setModal({ type: 'folder' })}
        rename={(id) => setModal({ type: 'project', id })}
        manage={(id, x, y) => setMenu({ type: 'project', x, y, id })}
        backup={() => setModal({ type: 'backup' })}
        dir={dir}
      />
      <main>
        <header className="topbar">
          <div className="crumb">
            <FolderOpen size={15} />
            <span>工作区</span>
            <ChevronRight size={13} />
            <b>{p?.folder || '项目库'}</b>
          </div>
          <div className="top-actions">
            <span className={'save-state ' + (ws.error ? 'error' : '')}>
              <i />
              {ws.error ? '保存失败' : ws.saving ? '正在保存' : '本地已保存'}
            </span>
            <span className="divider" />
            <button
              className="icon"
              onClick={() => setModal({ type: 'help' })}
              title="快捷键"
            >
              <CircleHelp />
            </button>
            <button className="outlined" onClick={(e) => openMenu('data', e)}>
              <ArrowDownToLine size={15} />
              导入 / 导出
            </button>
          </div>
        </header>
        {p ? (
          <>
            <section className="project-heading">
              <div className="project-symbol">
                <Waypoints size={24} />
              </div>
              <div>
                <h1>{p.name}</h1>
                {p.description && <p>{p.description}</p>}
              </div>
              <button
                className="icon"
                title="项目操作"
                onClick={(e) => openMenu('project', e, p.id)}
              >
                <Ellipsis />
              </button>
            </section>
            <div className="tabbar">
              <div className="tabs">
                {(
                  [
                    ['timeline', '时间线', Activity],
                    ['flow', '流程图', GitFork],
                    ['list', '事件列表', List],
                  ] as const
                ).map(([id, name, Icon]) => (
                  <button
                    className={view === id ? 'on' : ''}
                    key={id}
                    onClick={() => switchView(id)}
                  >
                    <Icon size={16} />
                    {name}
                  </button>
                ))}
              </div>
              <button
                className="textbtn"
                onClick={() => setModal({ type: 'stats' })}
              >
                <ChartNoAxesColumn size={15} />
                阶段统计
              </button>
            </div>
            <div className="workspace">
              <div className="canvas-column">
                <div className="workspace-tools">
                  <button className="primary" onClick={() => create('event')}>
                    <Plus size={16} />
                    普通事件
                  </button>
                  <button onClick={() => create('decision')}>
                    <Diamond size={15} />
                    分支
                  </button>
                  <button onClick={() => create('group')}>
                    <Frame size={15} />
                    分组
                  </button>
                  <span className="divider" />
                  <button
                    title="撤销"
                    disabled={!ws.undo}
                    onClick={() => ws.travel(true)}
                  >
                    <Undo2 size={16} />
                  </button>
                  <button
                    title="重做"
                    disabled={!ws.redo}
                    onClick={() => ws.travel(false)}
                  >
                    <Redo2 size={16} />
                  </button>
                  <span className="push" />
                  <button
                    title="定位到时间"
                    onClick={() => setModal({ type: 'jump' })}
                  >
                    <CalendarClock size={16} />
                  </button>
                  <button title="历史版本" onClick={openHistory}>
                    <History size={16} />
                  </button>
                </div>
                {view === 'list' ? (
                  <RecordList p={p} open={(id) => inspect(id)} />
                ) : (
                  <div className="canvas-area">
                    <Canvas
                      key={p.id + view}
                      api={api}
                      project={p}
                      view={view}
                      selection={selection}
                      select={select}
                      commit={ws.change}
                      create={create}
                      inspect={inspect}
                      menu={(id, x, y, time, worldY) => {
                        if (id && !selection.includes(id)) setSelection([id]);
                        setMenu({
                          type: id ? 'node' : 'add',
                          x,
                          y,
                          id: id || undefined,
                          time,
                          worldY,
                        });
                      }}
                    />
                    {!p.events.length && !p.groups.length && (
                      <div className="canvas-empty">
                        <MousePointer2 size={24} />
                        <h3>记录第一个事件</h3>
                        <p>
                          在时间刻度下方右键创建，或点击上方的「普通事件」。
                        </p>
                      </div>
                    )}
                    <div className="zoom-tools">
                      <button
                        title="缩小"
                        onClick={() => api.current?.zoom(0.72)}
                      >
                        <Minus size={15} />
                      </button>
                      <button
                        title="放大"
                        onClick={() => api.current?.zoom(1 / 0.72)}
                      >
                        <Plus size={15} />
                      </button>
                      <span className="divider" />
                      <button
                        title="适应窗口"
                        onClick={() => api.current?.fit()}
                      >
                        <Maximize size={15} />
                      </button>
                    </div>
                  </div>
                )}
                <div className="statusbar">
                  <span>
                    <Square size={11} />
                    {p.events.length} 个事件
                  </span>
                  <span>
                    <Waypoints size={12} />
                    {p.edges.length} 条连接
                  </span>
                  <span className="push" />
                  <span>
                    <Clock3 size={12} />
                    {p.zone}
                  </span>
                </div>
              </div>
              {panel && sel && (
                <Inspector
                  key={sel}
                  p={p}
                  id={sel}
                  tab={tab}
                  setTab={setTab}
                  commit={ws.change}
                  close={() => setPanel(false)}
                  remove={() => del()}
                  resetRoute={view === 'list' ? undefined : () => ws.change(d => resetEdgeRouting(d, view, sel))}
                  notify={ws.setNotice}
                />
              )}
            </div>
          </>
        ) : (
          <section className="empty-home">
            <img src="/mark.svg" />
            <h1>
              {ws.fatal
                ? '无法载入工作区'
                : ws.ready
                  ? '创建你的第一个项目'
                  : '打开工作区…'}
            </h1>
            <p>{ws.fatal || '从一个事件开始，沿着时间记录项目的推进。'}</p>
            <button
              className="primary"
              onClick={() => setModal({ type: 'project' })}
            >
              新建项目
            </button>
          </section>
        )}
      </main>
      {ws.error && (
        <div className="error-banner">
          {ws.error}
          <button onClick={ws.retry}>重试</button>
          <button onClick={() => guarded(ws.rescue)}>另存草稿副本</button>
        </div>
      )}
      {menu && (
        <div
          className="menu"
          role="menu"
          style={{
            left: Math.max(4, Math.min(menu.x, window.innerWidth - 196)),
            top: Math.max(4, Math.min(menu.y, window.innerHeight - 310)),
          }}
        >
          {menu.type === 'project' && (
            <>
              {menuAction('编辑项目 / 移动到文件夹', () =>
                setModal({ type: 'project', id: menu.id }),
              )}
              {menuAction('删除项目…', () =>
                setModal({ type: 'delete', id: menu.id }),
              )}
            </>
          )}
          {menu.type === 'add' &&
            (['event', 'decision', 'group'] as const).map((k, i) =>
              menuAction(
                ['新建普通事件', '新建分支决策', '新建事件分组'][i],
                () => create(k, menu.time, menu.worldY),
              ),
            )}
          {menu.type === 'node' && p && menu.id && (
            <>
              {menuAction('编辑文字与属性', () => inspect(menu.id!))}
              {p.events.some((e) => e.id === menu.id) && (
                <>
                  <button
                    role="menuitemcheckbox"
                    aria-checked={Boolean(p.events.find((e) => e.id === menu.id)?.anchor)}
                    onClick={() => {
                      ws.change((d) => toggleAnchor(d, menu.id!));
                      setMenu(null);
                    }}
                  >
                    {p.events.find((e) => e.id === menu.id)?.anchor ? '✓' : '○'} 独立时间锚点
                  </button>
                  {menuAction('修改颜色与边框', () => inspect(menu.id!))}
                  {menuAction('备注与附件', () => inspect(menu.id!, 'note'))}
                </>
              )}
              {view !== 'list' && p.edges.some(e => e.id === menu.id && e.style === 'step') &&
                menuAction('恢复自动布线', () => ws.change(d => resetEdgeRouting(d, view, menu.id!)))}
              {menuAction('复制选中对象', () => {
                copy();
                paste();
              })}
              {menuAction('删除选中对象', () =>
                del(selection.includes(menu.id!) ? selection : [menu.id!]),
              )}
            </>
          )}
          {menu.type === 'data' && (
            <>
              {menuAction('导入项目 JSON…', () => picker.current?.click())}
              {p && (
                <>
                  {menuAction('导出完整项目 JSON', () => downloadJSON(p))}
                  <hr />
                  {(['png', 'svg', 'pdf', 'md'] as const).map((f) =>
                    menuAction(
                      '导出 ' + (f === 'md' ? 'Markdown' : f.toUpperCase()),
                      () => guarded(() => exportProject(p, f, view)),
                    ),
                  )}
                </>
              )}
              {menuAction('备份目录…', () => setModal({ type: 'backup' }))}
            </>
          )}
        </div>
      )}
      <input
        ref={picker}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f)
            void guarded(async () => {
              const doc = await importProject(f);
              ws.add(doc);
              ws.setNotice('已恢复为独立项目');
            });
        }}
      />
      {modal && (
        <ProjectDialogs
          key={modal.type + (modal.id || '')}
          modal={modal}
          close={() => setModal(null)}
          target={ws.projects.find((p) => p.id === modal.id)}
          p={p}
          projects={ws.projects}
          folders={folders}
          add={ws.add}
          edit={ws.change}
          remove={ws.remove}
          versions={versions}
          dir={dir}
          savedAt={ws.savedAt}
          backupAt={ws.backupAt}
          initialTime={center().time}
          at={go}
          chooseDir={chooseDir}
          notify={ws.setNotice}
          folder={(name) => {
            const next = [...new Set([...folderNames, name])];
            setFolderNames(next);
            localStorage.setItem('traceline.folders', JSON.stringify(next));
          }}
        />
      )}
      {ws.notice && (
        <div role="status" className="toast">
          <CheckCheck size={16} />
          {ws.notice}
          <button aria-label="关闭消息" onClick={() => ws.setNotice('')}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
