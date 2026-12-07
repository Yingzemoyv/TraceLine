import { useState } from 'react';
import { Search, Square, Diamond, Flag, ArrowUpRight } from 'lucide-react';
import { fullTime, type Project } from './model';
export default function RecordList({
  p,
  open,
}: {
  p: Project;
  open: (id: string) => void;
}) {
  const [q, setQ] = useState(''),
    [filter, setFilter] = useState('');
  const items = p.events
    .filter(
      (e) =>
        (filter === '' ||
          (filter === 'milestone' && e.milestone) ||
          e.kind === filter) &&
        [e.title, e.description, e.note, ...e.tags]
          .join(' ')
          .toLowerCase()
          .includes(q.toLowerCase()),
    )
    .sort((a, b) => a.time - b.time);
  return (
    <section className="list-view">
      <div className="list-tools">
        <label className="search">
          <Search size={15} />
          <input
            placeholder="查找标题、标签或备注"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <select
          aria-label="筛选记录"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">全部记录</option>
          <option value="event">普通事件</option>
          <option value="decision">分支决策</option>
          <option value="milestone">里程碑</option>
        </select>
      </div>
      <table>
        <thead>
          <tr>
            <th>事件</th>
            <th>发生时间</th>
            <th>分组 / 标签</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((e) => (
            <tr onClick={() => open(e.id)} key={e.id}>
              <td>
                {e.kind === 'decision' ? <Diamond /> : <Square />}
                {e.title} {e.milestone && <Flag size={12} />}
              </td>
              <td>{fullTime(e.time, p.zone)}</td>
              <td>
                {[p.groups.find((g) => g.id === e.groupId)?.title, ...e.tags]
                  .filter(Boolean)
                  .join(' · ') || '—'}
              </td>
              <td>
                <button aria-label={'查看 ' + e.title}>
                  <ArrowUpRight size={15} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!items.length && <p className="muted">没有符合条件的记录。</p>}
    </section>
  );
}
