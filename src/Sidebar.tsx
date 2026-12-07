import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderClosed,
  FolderOpen,
  FolderPlus,
  HardDrive,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Waypoints,
  MoreHorizontal,
} from 'lucide-react';
import type { Project } from './model';
type Props = {
  projects: Project[];
  active: string;
  folders: string[];
  choose: (id: string) => void;
  add: () => void;
  newFolder: () => void;
  rename: (id: string) => void;
  manage: (id: string, x: number, y: number) => void;
  backup: () => void;
  dir: string | null;
};
export default function Sidebar({
  projects,
  active,
  folders,
  choose,
  add,
  newFolder,
  rename,
  manage,
  backup,
  dir,
}: Props) {
  const [w, setW] = useState(
      Number(localStorage.getItem('traceline.width')) || 220,
    ),
    [fold, setFold] = useState(
      localStorage.getItem('traceline.fold') === 'true',
    );
  const [closed, setClosed] = useState<string[]>(
      JSON.parse(localStorage.getItem('traceline.folders.closed') || '[]'),
    ),
    [q, setQ] = useState('');
  const toggle = () => {
    setFold(!fold);
    localStorage.setItem('traceline.fold', String(!fold));
  };
  const sections = [
    ...new Set(['', ...folders, ...projects.map((p) => p.folder)]),
  ];
  return (
    <aside
      className={'sidebar ' + (fold ? 'folded' : '')}
      style={{ width: fold ? 58 : w }}
    >
      <div className="brand">
        <img src="/mark.svg" alt="" />
        {!fold && <strong>TraceLine</strong>}
        <button aria-label={fold ? '展开侧栏' : '折叠侧栏'} onClick={toggle}>
          {fold ? <PanelLeftOpen /> : <PanelLeftClose />}
        </button>
      </div>
      {fold ? (
        <div className="rail">
          <button title="新建项目" onClick={add}>
            <Plus />
          </button>
          {projects.map((p) => (
            <button
              className={active === p.id ? 'current' : ''}
              key={p.id}
              title={p.name}
              onClick={() => choose(p.id)}
            >
              <Waypoints />
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="space-name">
            <span className="monogram">T</span>
            <div>
              <b>本地工作区</b>
              <small>个人空间</small>
            </div>
          </div>
          <div className="side-tools">
            <button className="newproject" onClick={add}>
              <Plus size={16} />
              新建项目
            </button>
            <button title="新建文件夹" onClick={newFolder}>
              <FolderPlus size={17} />
            </button>
          </div>
          <label className="search">
            <Search size={14} />
            <input
              aria-label="搜索项目"
              placeholder="搜索项目"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <div className="section-label">
            项目库 <span>{projects.length}</span>
          </div>
          <nav>
            {sections.map((folder) => {
              const items = projects.filter(
                (p) =>
                  p.folder === folder &&
                  p.name.toLowerCase().includes(q.toLowerCase()),
              );
              if ((!folder && !items.length) || (q && !items.length))
                return null;
              const hide = closed.includes(folder) && !q;
              return (
                <div key={folder || 'root'}>
                  {folder && (
                    <button
                      className="folder-row"
                      onClick={() => {
                        const next = closed.includes(folder)
                          ? closed.filter((x) => x !== folder)
                          : [...closed, folder];
                        setClosed(next);
                        localStorage.setItem(
                          'traceline.folders.closed',
                          JSON.stringify(next),
                        );
                      }}
                    >
                      {hide ? (
                        <ChevronRight size={13} />
                      ) : (
                        <ChevronDown size={13} />
                      )}{' '}
                      {hide ? (
                        <FolderClosed size={15} />
                      ) : (
                        <FolderOpen size={15} />
                      )}{' '}
                      {folder}
                    </button>
                  )}
                  {!hide &&
                    items.map((p) => (
                      <div
                        key={p.id}
                        className={
                          'project-row ' + (active === p.id ? 'current' : '')
                        }
                      >
                        <button
                          onClick={() => choose(p.id)}
                          onDoubleClick={() => rename(p.id)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            manage(p.id, e.clientX, e.clientY);
                          }}
                        >
                          <Waypoints size={15} />
                          <span>{p.name}</span>
                        </button>
                        <button
                          aria-label={'管理 ' + p.name}
                          onClick={(e) => manage(p.id, e.clientX, e.clientY)}
                        >
                          <MoreHorizontal size={14} />
                        </button>
                      </div>
                    ))}
                </div>
              );
            })}
          </nav>
        </>
      )}
      <button className="side-backup" title="本地备份" onClick={backup}>
        <HardDrive size={17} />
        {!fold && (
          <span>
            <b>本地备份</b>
            <small>{dir || '选择备份文件夹'}</small>
          </span>
        )}
      </button>
      {!fold && (
        <div
          className="splitter"
          onPointerDown={(e) => {
            const el = e.currentTarget;
            el.setPointerCapture(e.pointerId);
            el.onpointermove = (ev) => {
              const width = Math.max(160, Math.min(360, ev.clientX));
              setW(width);
              localStorage.setItem('traceline.width', String(width));
            };
            el.onpointerup = () => {
              el.onpointermove = null;
              el.onpointerup = null;
            };
          }}
        />
      )}
    </aside>
  );
}
