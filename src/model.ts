import type { ProjectRouting } from './routing';
export type View = 'timeline' | 'flow' | 'list';
export type Kind = 'event' | 'decision' | 'group';
export type Point = { x: number; y: number };
export interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
  sha256: string;
  data: string;
}
export interface EventItem {
  id: string;
  title: string;
  kind: 'event' | 'decision';
  time: number;
  anchor?: { cardLeftTime: number; y: number };
  y: number;
  width: number;
  height: number;
  flow: Point;
  fill: string;
  border: string;
  ink: string;
  description: string;
  note: string;
  tags: string[];
  milestone: boolean;
  notesLayout?: Partial<Record<'timeline' | 'flow', { open: boolean; x: number; y: number }>>;
  groupId: string | null;
  attachments: Attachment[];
}
export interface Group {
  id: string;
  title: string;
  start: number;
  end: number | null;
  y: number;
  height: number;
  fill: string;
}
export interface Link {
  id: string;
  source: string;
  target: string;
  sourceHandle: string;
  targetHandle: string;
  label: string;
  color: string;
  style: 'step' | 'straight' | 'smooth';
}
export interface Project {
  id: string;
  name: string;
  description: string;
  zone: string;
  folder: string;
  createdAt: number;
  updatedAt: number;
  savedAt?: number;
  revision: number;
  routing?: ProjectRouting;
  events: EventItem[];
  groups: Group[];
  edges: Link[];
}
export type Edit = (project: Project) => void;
export const uid = () => crypto.randomUUID();
export const palette = [
  { name: '靛蓝', fill: '#eef1ff', border: '#8898dd', ink: '#28345d' },
  { name: '青绿', fill: '#e6f4ec', border: '#8cbaa1', ink: '#24533f' },
  { name: '琥珀', fill: '#fff4d9', border: '#d6b16a', ink: '#6f5325' },
  { name: '珊瑚', fill: '#ffebe6', border: '#d4a097', ink: '#713e35' },
  { name: '紫藤', fill: '#f0eafa', border: '#b29acc', ink: '#4e3870' },
  { name: '石墨', fill: '#eef0f3', border: '#a7aeba', ink: '#495464' },
];
export function newProject(
  name: string,
  description = '',
  folder = '',
): Project {
  const now = Date.now();
  return {
    id: uid(),
    name,
    description,
    folder,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    createdAt: now,
    updatedAt: now,
    revision: 0,
    events: [],
    groups: [],
    edges: [],
  };
}
export function newEvent(
  kind: EventItem['kind'],
  time: number,
  y: number,
  flow: Point,
): EventItem {
  const { fill, border, ink } = palette[kind === 'decision' ? 2 : 0];
  return {
    id: uid(),
    title: kind === 'decision' ? '新决策' : '新事件',
    kind,
    time: Math.round(time / 60000) * 60000,
    y,
    width: kind === 'decision' ? 158 : 156,
    height: kind === 'decision' ? 110 : 72,
    flow,
    fill,
    border,
    ink,
    description: '',
    note: '',
    tags: [],
    milestone: false,
    groupId: null,
    attachments: [],
  };
}
export function exampleProject(): Project {
  const p = newProject(
    'MAC 阵列优化',
    '记录设计、方案比较与验证结论。',
    '示例项目',
  );
  p.zone = 'Asia/Shanghai';
  const t = Date.parse('2026-12-03T09:00:00+08:00');
  const records: [string, number, number, number, EventItem['kind']][] = [
    ['完成初版设计', 0, 195, 0, 'event'],
    ['时序是否达标？', 2, 175, 2, 'decision'],
    ['增加流水线级数', 4.5, 90, 1, 'event'],
    ['调整组合逻辑', 4.5, 292, 4, 'event'],
    ['统一仿真验证', 7, 195, 0, 'event'],
    ['确认优化方案', 9.5, 195, 1, 'event'],
  ];
  p.events = records.map(([title, h, y, color, kind]) => ({
    ...newEvent(kind, t + h * 3600000, y, { x: h * 107, y }),
    title,
    ...Object.fromEntries(
      Object.entries(palette[color]).filter(([k]) => k !== 'name'),
    ),
  }));
  p.events[2].note = '采用流水线方案，分段检查关键路径。';
  p.events[5].milestone = true;
  p.edges = [
    [0, 1],
    [1, 2],
    [1, 3],
    [2, 4],
    [3, 4],
    [4, 5],
  ].map(([a, b]) => ({
    id: uid(),
    source: p.events[a].id,
    target: p.events[b].id,
    sourceHandle: 'right',
    targetHandle: 'left',
    label: '',
    color: '#6d778a',
    style: 'step',
  }));
  return p;
}
export function removeItems(p: Project, ids: string[]) {
  const selected = new Set(ids);
  p.events = p.events.filter((e) => !selected.has(e.id));
  p.events.forEach((e) => {
    if (e.groupId && selected.has(e.groupId)) e.groupId = null;
  });
  p.groups = p.groups.filter((g) => !selected.has(g.id));
  p.edges = p.edges.filter(
    (e) => ![e.id, e.source, e.target].some((id) => selected.has(id)),
  );
}
export function fullTime(t: number, zone: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: zone,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(t);
}
