import { useState } from 'react';
import { Dialog } from './Dialog';
import { newProject, type Project, type Edit, fullTime } from './model';
import { timeInput, readTime } from './Inspector';
export type Modal = {
  type:
    | 'project'
    | 'folder'
    | 'delete'
    | 'stats'
    | 'history'
    | 'backup'
    | 'jump'
    | 'help';
  id?: string;
};
type Props = {
  modal: Modal;
  close: () => void;
  p?: Project;
  target?: Project;
  projects: Project[];
  folders: string[];
  folder: (name: string) => void;
  add: (p: Project) => void;
  edit: (e: Edit, id?: string) => void;
  remove: (id: string) => Promise<void>;
  at?: (t: number, id?: string) => void;
  initialTime: number;
  versions: { at: number; project: Project }[];
  dir: string | null;
  savedAt?: number;
  backupAt?: number;
  chooseDir: () => void;
  notify: (s: string) => void;
};
export default function ProjectDialogs({
  modal,
  close,
  p,
  target,
  projects,
  folders,
  folder,
  add,
  edit,
  remove,
  at,
  initialTime,
  versions,
  dir,
  savedAt,
  backupAt,
  chooseDir,
  notify,
}: Props) {
  const [confirm, setConfirm] = useState<number | null>(null);
  const names = projects.map((x) => x.name);
  let n = 1;
  while (names.includes('项目' + n)) n++;
  const titles = {
    project: target ? '编辑项目' : '新建项目',
    folder: '新建文件夹',
    delete: '删除项目',
    stats: '阶段统计',
    history: '历史版本',
    backup: '本地备份',
    jump: '定位到时间',
    help: '画布快捷键',
  };
  const finish = () => close();
  return (
    <Dialog title={titles[modal.type]} close={close}>
      {modal.type === 'project' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget),
              name = String(data.get('name')).trim(),
              description = String(data.get('description')).trim(),
              category = String(data.get('folder'));
            if (!name) return;
            if (target)
              edit((d) => {
                Object.assign(d, { name, description, folder: category });
              }, target.id);
            else add(newProject(name, description, category));
            finish();
          }}
        >
          <label className="field">
            项目名称
            <input
              name="name"
              required
              autoFocus
              onFocus={(e) => e.target.select()}
              defaultValue={target?.name || '项目' + n}
            />
          </label>
          <label className="field">
            说明
            <textarea
              name="description"
              rows={3}
              defaultValue={target?.description}
              placeholder="记录这个项目的目标（可选）"
            />
          </label>
          <label className="field">
            文件夹
            <select name="folder" defaultValue={target?.folder || ''}>
              <option value="">工作区根目录</option>
              {folders.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <div className="modal-actions">
            <button type="button" onClick={close}>
              取消
            </button>
            <button className="primary">
              {target ? '保存修改' : '创建项目'}
            </button>
          </div>
        </form>
      )}
      {modal.type === 'folder' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const name = String(
              new FormData(e.currentTarget).get('name'),
            ).trim();
            if (name) {
              folder(name);
              finish();
            }
          }}
        >
          <label className="field">
            文件夹名称
            <input name="name" autoFocus required />
          </label>
          <div className="modal-actions">
            <button className="primary">创建文件夹</button>
          </div>
        </form>
      )}
      {modal.type === 'delete' && target && (
        <>
          <p>
            删除「{target.name}
            」会移除其中的事件、连线、附件和本地历史版本。已导出的备份仍可恢复。
          </p>
          <div className="modal-actions">
            <button onClick={close}>取消</button>
            <button
              className="destructive"
              onClick={async () => {
                try {
                  await remove(target.id);
                  finish();
                } catch (e) {
                  notify(String(e));
                }
              }}
            >
              确认删除
            </button>
          </div>
        </>
      )}
      {modal.type === 'backup' && (
        <>
          <p>
            选择一个 Windows 文件夹。项目保存后，TraceLine
            会在该目录写入含附件的完整 JSON 副本。
          </p>
          <dl>
            <dt>当前目录</dt>
            <dd>{dir || '尚未设置'}</dd>
            <dt>本项目上次本地保存</dt>
            <dd>
              {savedAt ? new Date(savedAt).toLocaleString('zh-CN') : '尚无记录'}
            </dd>
            <dt>本项目上次磁盘备份</dt>
            <dd>
              {backupAt
                ? new Date(backupAt).toLocaleString('zh-CN')
                : '尚无记录'}
            </dd>
          </dl>
          <div className="modal-actions">
            <button className="primary" onClick={chooseDir}>
              {dir ? '重新连接或更换目录' : '选择备份目录'}
            </button>
          </div>
        </>
      )}
      {modal.type === 'jump' && p && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            at?.(
              readTime(
                String(new FormData(e.currentTarget).get('time')),
                p.zone,
              ),
            );
            finish();
          }}
        >
          <label className="field">
            日期与时间
            <input
              type="datetime-local"
              name="time"
              defaultValue={timeInput(initialTime, p.zone)}
              required
              autoFocus
            />
          </label>
          <div className="modal-actions">
            <button className="primary">定位</button>
          </div>
        </form>
      )}
      {modal.type === 'stats' && p && (
        <div className="stats">
          {[{ id: '', title: '整个项目' }, ...p.groups].map((g) => {
            const items = p.events
              .filter((e) => !g.id || e.groupId === g.id)
              .sort((a, b) => a.time - b.time);
            return (
              <section key={g.id}>
                <b>{g.title}</b>
                <p>
                  {items.length} 个事件 ·{' '}
                  {items.filter((e) => e.kind === 'decision').length} 个决策 ·{' '}
                  {items.filter((e) => e.milestone).length} 个里程碑
                </p>
                {items.length > 0 && (
                  <button
                    onClick={() => {
                      at?.(items[0].time, items[0].id);
                      close();
                    }}
                  >
                    {fullTime(items[0].time, p.zone)} 至{' '}
                    {fullTime(items.at(-1)!.time, p.zone)} ↗
                  </button>
                )}
              </section>
            );
          })}
        </div>
      )}
      {modal.type === 'history' && p && (
        <>
          <p className="muted">最近 10 个保存版本。恢复会保留当前版本。</p>
          {!versions.length && <p>尚无历史版本。</p>}
          {versions.map((v, i) => (
            <div className="history-row" key={i}>
              <span>
                {fullTime(v.at, p.zone)}
                <small>
                  版本 {v.project.revision} · {v.project.events.length} 个事件
                </small>
              </span>
              <button
                onClick={() => {
                  if (confirm !== i) {
                    setConfirm(i);
                    return;
                  }
                  edit((d) => {
                    const { id, revision } = d;
                    Object.assign(d, v.project, { id, revision });
                  });
                  close();
                }}
              >
                {confirm === i ? '确认恢复' : '恢复'}
              </button>
            </div>
          ))}
        </>
      )}
      {modal.type === 'help' && (
        <dl>
          {[
            ['新建事件 / 分支', 'N / D'],
            ['编辑标题', '双击标题'],
            ['建立连线', '从边缘圆点拖到另一事件'],
            ['画布平移 / 缩放', '拖动空白处 / Ctrl + 滚轮'],
            ['多选 / 框选', 'Shift + 点击 / Shift + 拖动'],
            ['复制 / 粘贴', 'Ctrl + C / V'],
            ['撤销 / 重做', 'Ctrl + Z / Shift + Z'],
            ['适应屏幕 / 取消', 'F / Esc'],
            ['删除选中对象', 'Delete'],
          ].map(([k, v]) => (
            <div className="key-row" key={k}>
              <span>{k}</span>
              <kbd>{v}</kbd>
            </div>
          ))}
        </dl>
      )}
    </Dialog>
  );
}
