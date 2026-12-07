import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatRange,
  dateMarkers,
  ticks,
  toTime,
  toX,
  MINUTE,
} from '../src/time.ts';

const zone = 'Asia/Shanghai';
const at = (text) => Date.parse(text + '+08:00');
const groupStart = at('2026-12-03T16:00');
const label = (from, to, width = 100) =>
  formatRange(groupStart, null, zone, to - from, from, to, width);

test('分组时刻随可见跨度变化，宽度不足时在长视图省略小时', () => {
  assert.equal(label(at('2026-12-03T00:00'), at('2026-12-04T00:00')), '16:00');
  assert.equal(
    label(at('2026-12-01T00:00'), at('2026-12-15T00:00')),
    '3日 16:00',
  );
  assert.equal(
    label(at('2026-11-30T00:00'), at('2026-12-30T00:00')),
    '12月3日 16:00',
  );
  assert.equal(
    label(at('2026-11-01T00:00'), at('2026-12-30T00:00')),
    '12月3日',
  );
  assert.equal(
    label(at('2026-11-01T00:00'), at('2027-02-01T00:00'), 200),
    '2026年12月3日 16:00',
  );
  const end = groupStart + 2 * 60 * MINUTE;
  assert.equal(
    formatRange(groupStart, end, zone, 12 * 60 * MINUTE),
    '16:00 — 18:00',
  );
});

test('同刻投影往返、跨年午夜和半年日历刻度', () => {
  assert.equal(toTime(toX(groupStart)), groupStart);
  const start = at('2026-12-31T20:00'),
    end = at('2027-01-01T04:00');
  const dates = dateMarkers(start, end, 2, zone);
  assert.ok(dates.some((d) => d.label.includes('2027年1月1日')));
  assert.ok(
    ticks(start, end, 2, zone).some((d) => d.time === at('2027-01-01T00:00')),
  );
  const months = ticks(
    at('2026-11-15T00:00'),
    at('2027-05-15T00:00'),
    0.003,
    zone,
  );
  assert.deepEqual(
    months.map(
      (m) =>
        +new Intl.DateTimeFormat('en', {
          timeZone: zone,
          day: 'numeric',
        }).format(m.time),
    ),
    Array(months.length).fill(1),
  );
  assert.ok(months.length >= 4);
});

test('夏令时切换日的六小时刻度与项目当地时钟一致', () => {
  for (const [from, to] of [
    ['2026-03-08T00:00:00-05:00', '2026-03-08T23:59:00-04:00'],
    ['2026-11-01T00:00:00-04:00', '2026-11-01T23:59:00-05:00'],
  ]) {
    const marks = ticks(
      Date.parse(from),
      Date.parse(to),
      0.3,
      'America/New_York',
    );
    assert.deepEqual(
      marks.map((t) => t.label),
      ['00:00', '06:00', '12:00', '18:00'],
    );
  }
  const dates = dateMarkers(
    at('2026-12-01T00:00'),
    at('2026-12-15T00:00'),
    0.065,
    zone,
  );
  assert.ok(dates.some((t) => t.label.includes('日')));
  const far = dateMarkers(
    at('2010-01-01T00:00'),
    at('2030-01-01T00:00'),
    0.0002,
    zone,
  );
  assert.ok(far.at(-1).time > at('2027-01-01T00:00'));
});
