import { useRef, useState } from 'react';
import Markdown from 'react-markdown';
import {
  Paperclip,
  X,
  Trash2,
  Download,
  Check,
  PanelRight,
  Flag,
} from 'lucide-react';
import { TZDate } from '@date-fns/tz';
import { createAttachment } from './storage';
import { fitGroups, groupRect, resizeGroup, toggleAnchor } from './layout';
import { toX } from './time';
import {
  fullTime,
  palette,
  type Project,
  type Edit,
  type EventItem,
  type Group,
  type Link,
} from './model';

export const timeInput = (n: number, z: string) => {
  const d = new TZDate(n, z),
    pad = (x: number) => String(x).padStart(2, '0');
  return (
    d.getFullYear() +
    '-' +
    pad(d.getMonth() + 1) +
    '-' +
    pad(d.getDate()) +
    'T' +
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes())
  );
};
export function readTime(v: string, z: string) {
  const [y, m, d, h, min] = v.split(/[-T:]/).map(Number);
  return +new TZDate(y, m - 1, d, h, min, 0, 0, z);
}
export function Field({
  name,
  value,
  save,
  multi = false,
  type = 'text',
  required = false,
}: {
  name: string;
  value: string;
  save: (s: string) => void;
  multi?: boolean;
  type?: string;
  required?: boolean;
}) {
  const props = {
    defaultValue: value,
    'aria-label': name,
    onBlur: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (required && !e.target.value.trim()) {
        e.target.value = value;
        return;
      }
      if (e.target.value !== value) save(e.target.value);
    },
    onKeyDown: (
      e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      if (e.nativeEvent.isComposing) return;
      if (!multi && e.key === 'Enter') e.currentTarget.blur();
      if (e.key === 'Escape') {
        e.currentTarget.value = value;
        e.currentTarget.blur();
      }
    },
  };
  return (
    <label className="field">
      <span>{name}</span>
      {multi ? (
        <textarea key={value} rows={4} {...props} />
      ) : (
        <input key={value} type={type} {...props} />
      )}
    </label>
  );
}
type Props = {
  p: Project;
  id: string;
  tab: 'info' | 'note';
  setTab: (t: 'info' | 'note') => void;
  commit: (edit: Edit) => void;
  close: () => void;
  remove: () => void;
  notify: (s: string) => void;
  resetRoute?: () => void;
};
export default function Inspector({
  p,
  id,
  tab,
  setTab,
  commit,
  close,
  remove,
  notify,
  resetRoute,
}: Props) {
  const e = p.events.find((v) => v.id === id),
    g = p.groups.find((v) => v.id === id),
    line = p.edges.find((v) => v.id === id);
  const file = useRef<HTMLInputElement>(null),
    [preview, setPreview] = useState(false);
  function ev(patch: Partial<EventItem>) {
    commit((d) => {
      const obj = d.events.find((v) => v.id === id);
      if (obj) {
        Object.assign(obj, patch);
        if (obj.groupId) fitGroups(d, [obj.groupId]);
      }
    });
  }
  function gr(patch: Partial<Group>) {
    commit((d) => {
      const obj = d.groups.find((v) => v.id === id);
      if (obj) Object.assign(obj, patch);
    });
  }
  function edge(patch: Partial<Link>) {
    commit((d) => {
      const obj = d.edges.find((v) => v.id === id);
      if (obj) Object.assign(obj, patch);
    });
  }
  if (!e && !g && !line) return null;
  return (
    <aside className="inspector">
      <div className="panel-head">
        <PanelRight size={15} />
        <b>{e ? '事件属性' : g ? '分组属性' : '连线属性'}</b>
        <button aria-label="关闭属性" onClick={close}>
          <X size={16} />
        </button>
      </div>
      {e && (
        <div className="tabs small">
          <button
            className={tab === 'info' ? 'on' : ''}
            onClick={() => setTab('info')}
          >
            属性
          </button>
          <button
            className={tab === 'note' ? 'on' : ''}
            onClick={() => setTab('note')}
          >
            备注与附件
          </button>
        </div>
      )}
      <div className="panel-body">
        {e && tab === 'info' && (
          <>
            <Field
              name="标题"
              value={e.title}
              save={(title) => ev({ title })}
              required
            />
            <label className="field">
              类型
              <select
                value={e.kind}
                onChange={(v) =>
                  ev({ kind: v.target.value as EventItem['kind'] })
                }
              >
                <option value="event">普通事件</option>
                <option value="decision">分支决策</option>
              </select>
            </label>
            <Field
              name="发生时间"
              type="datetime-local"
              value={timeInput(e.time, p.zone)}
              required
              save={(v) => ev({ time: readTime(v, p.zone) })}
            />
            <small>
              {fullTime(e.time, p.zone)} · {p.zone}
            </small>
            <Field
              name="说明"
              value={e.description}
              save={(description) => ev({ description })}
              multi
            />
            <Field
              name="标签（逗号分隔）"
              value={e.tags.join('，')}
              save={(v) =>
                ev({
                  tags: [
                    ...new Set(
                      v
                        .split(/[,，]/)
                        .map((t) => t.trim())
                        .filter(Boolean),
                    ),
                  ],
                })
              }
            />
            <label className="field">
              所属分组
              <select
                value={e.groupId ?? ''}
                onChange={(v) => ev({ groupId: v.target.value || null })}
              >
                <option value="">未分组</option>
                {p.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={Boolean(e.anchor)}
                onChange={() => commit((d) => toggleAnchor(d, id))}
              />
              独立时间锚点
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={e.milestone}
                onChange={(v) => ev({ milestone: v.target.checked })}
              />
              <Flag size={14} />
              里程碑
            </label>
            <label className="field">卡片配色</label>
            <div className="swatches">
              {palette.map((c) => (
                <button
                  title={c.name}
                  key={c.name}
                  style={{ background: c.fill, borderColor: c.border }}
                  onClick={() =>
                    ev({ fill: c.fill, border: c.border, ink: c.ink })
                  }
                >
                  {e.fill === c.fill && <Check size={13} />}
                </button>
              ))}
            </div>
            {(
              [
                ['填充', 'fill'],
                ['边框', 'border'],
                ['文字', 'ink'],
              ] as const
            ).map(([name, key]) => (
              <label className="colorrow" key={key}>
                {name}
                <input
                  type="color"
                  value={e[key]}
                  onChange={(v) => ev({ [key]: v.target.value })}
                />
              </label>
            ))}
          </>
        )}
        {e && tab === 'note' && (
          <>
            <div className="panel-head">
              <b>Markdown 备注</b>
              <button onClick={() => setPreview(!preview)}>
                {preview ? '编辑' : '预览'}
              </button>
            </div>
            {preview ? (
              <article className="markdown">
                <Markdown>{e.note || '暂无备注'}</Markdown>
              </article>
            ) : (
              <Field
                name="备注内容"
                multi
                value={e.note}
                save={(note) => ev({ note })}
              />
            )}
            <div className="panel-head">
              <b>附件</b>
              <button onClick={() => file.current?.click()}>
                <Paperclip size={13} /> 添加
              </button>
            </div>
            <input
              hidden
              multiple
              type="file"
              ref={file}
              onChange={async (v) => {
                const files = Array.from(v.target.files || []);
                v.target.value = '';
                try {
                  const items = await Promise.all(files.map(createAttachment));
                  commit((d) => {
                    d.events
                      .find((x) => x.id === id)
                      ?.attachments.push(...items);
                  });
                } catch (err) {
                  notify(String(err));
                }
              }}
            />
            {e.attachments.map((a) => (
              <div className="attachment" key={a.id}>
                {a.type.startsWith('image/') && (
                  <img
                    alt={a.name}
                    src={'data:' + a.type + ';base64,' + a.data}
                  />
                )}
                <a
                  download={a.name}
                  href={'data:application/octet-stream;base64,' + a.data}
                >
                  <Download size={14} />
                  {a.name}
                </a>
                <button
                  title="移除附件"
                  onClick={() =>
                    ev({
                      attachments: e.attachments.filter((x) => x.id !== a.id),
                    })
                  }
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </>
        )}
        {g && (
          <>
            <Field
              name="分组标题"
              value={g.title}
              required
              save={(title) => gr({ title })}
            />
            <Field
              name="开始时间"
              type="datetime-local"
              value={timeInput(g.start, p.zone)}
              required
              save={(v) => {
                const start = readTime(v, p.zone);
                commit((d) => {
                  const group = d.groups.find((item) => item.id === id);
                  if (!group) return;
                  if (group.end === null) {
                    group.start = start;
                    fitGroups(d, [id]);
                  } else {
                    const rect = groupRect(group);
                    const right = toX(group.end);
                    const left = Math.min(toX(start), right - 1);
                    resizeGroup(d, id, { ...rect, x: left, width: right - left });
                  }
                });
              }}
            />
            <Field
              name="结束时间（可留空）"
              type="datetime-local"
              value={g.end === null ? '' : timeInput(g.end, p.zone)}
              save={(v) => {
                const end = v ? readTime(v, p.zone) : null;
                if (end !== null && end < g.start) {
                  notify('结束时间须晚于开始时间');
                  return;
                }
                commit((d) => {
                  const group = d.groups.find((item) => item.id === id);
                  if (!group) return;
                  if (end === null) {
                    group.end = null;
                    fitGroups(d, [id]);
                  } else {
                    const rect = groupRect(group);
                    resizeGroup(d, id, { ...rect, width: Math.max(1, toX(end) - rect.x) });
                  }
                });
              }}
            />
            <Field
              name="分组高度"
              type="number"
              value={String(g.height)}
              save={(v) => commit((d) => {
                const group = d.groups.find((item) => item.id === id);
                if (group) resizeGroup(d, id, { ...groupRect(group), height: Math.max(80, Number(v) || 80) });
              })}
            />
            <label className="colorrow">
              背景色
              <input
                type="color"
                value={g.fill}
                onChange={(v) => gr({ fill: v.target.value })}
              />
            </label>
            <label className="field">组内事件</label>
            {p.events.map((i) => (
              <label className="check" key={i.id}>
                <input
                  type="checkbox"
                  checked={i.groupId === id}
                  onChange={(v) => {
                    const checked = v.target.checked;
                    commit((d) => {
                      d.events.find((x) => x.id === i.id)!.groupId = checked
                        ? id
                        : null;
                      if (checked) fitGroups(d, [id]);
                    });
                  }}
                />
                {i.title}
              </label>
            ))}
          </>
        )}
        {line && (
          <>
            <Field
              name="连线文字"
              value={line.label}
              save={(label) => edge({ label })}
            />
            <label className="field">
              路径
              <select
                value={line.style}
                onChange={(v) =>
                  edge({ style: v.target.value as Link['style'] })
                }
              >
                <option value="step">折线</option>
                <option value="straight">直线</option>
                <option value="smooth">平滑曲线</option>
              </select>
            </label>
            <label className="colorrow">
              线条颜色
              <input
                type="color"
                value={line.color}
                onChange={(v) => edge({ color: v.target.value })}
              />
            </label>
            {line.style === 'step' && resetRoute && (
              <button onClick={resetRoute}>恢复自动布线</button>
            )}
          </>
        )}
        <button className="danger textbtn" onClick={remove}>
          <Trash2 size={14} />
          {g ? '解散分组' : '删除' + (line ? '连线' : '事件')}
        </button>
      </div>
    </aside>
  );
}
