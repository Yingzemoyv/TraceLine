import { TZDate } from '@date-fns/tz';

export const ORIGIN = Date.UTC(2026, 0, 1);
export const MINUTE = 60_000;
export const PIXELS_PER_MINUTE = 1.5;
export const toX = (time: number) =>
  ((time - ORIGIN) / MINUTE) * PIXELS_PER_MINUTE;
export const toTime = (x: number) => ORIGIN + (x / PIXELS_PER_MINUTE) * MINUTE;

export function formatDate(time: number, zone: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: zone,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(time);
}

function oneMonthLater(start: number, zone: string) {
  const limit = new TZDate(start, zone);
  const day = limit.getDate();
  limit.setDate(1);
  limit.setMonth(limit.getMonth() + 2);
  limit.setDate(0);
  limit.setDate(Math.min(day, limit.getDate()));
  return +limit;
}

export function formatRange(
  start: number,
  end: number | null,
  zone: string,
  visibleSpan: number,
  visibleStart = start,
  visibleEnd = visibleStart + visibleSpan,
  availableWidth = Infinity,
) {
  const day = 24 * 60 * MINUTE;
  const first = new TZDate(visibleStart, zone);
  const last = new TZDate(visibleEnd, zone);
  const crossYear = first.getFullYear() !== last.getFullYear();
  const crossMonth = crossYear || first.getMonth() !== last.getMonth();
  const longView = visibleEnd > oneMonthLater(visibleStart, zone);
  const showDate = visibleSpan > day;
  const showHour = !longView || availableWidth >= (end === null ? 140 : 280);
  const format = (time: number) => {
    const date = new TZDate(time, zone);
    const datePart = !showDate
      ? ''
      : `${crossYear ? `${date.getFullYear()}年` : ''}${crossMonth ? `${date.getMonth() + 1}月` : ''}${date.getDate()}日`;
    const hour = showHour ? formatTime(time, zone) : '';
    return `${datePart}${datePart && hour ? ' ' : ''}${hour}`;
  };
  return `${format(start)}${end === null ? '' : ` — ${format(end)}`}`;
}

export function dateMarkers(
  start: number,
  end: number,
  zoom: number,
  zone: string,
) {
  const date = new TZDate(start, zone);
  date.setHours(0, 0, 0, 0);
  const monthMode = end > oneMonthLater(start, zone);
  if (monthMode) date.setDate(1);
  const monthStride = Math.max(1, Math.floor(150 / (30 * 1440 * zoom)));
  const format = new Intl.DateTimeFormat(
    'zh-CN',
    monthMode
      ? { timeZone: zone, year: 'numeric', month: 'long' }
      : {
          timeZone: zone,
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          weekday: 'short',
        },
  );
  const out: { time: number; label: string }[] = [];
  while (+date <= end && out.length < 200) {
    const time = Math.max(+date, start);
    const previous = out.at(-1);
    if (!previous || ((time - previous.time) / MINUTE) * zoom >= 150)
      out.push({ time, label: format.format(date) });
    else if (end - start <= 1440 * MINUTE)
      out[out.length - 1] = { time, label: format.format(date) };
    if (monthMode) date.setMonth(date.getMonth() + monthStride);
    else date.setDate(date.getDate() + 1);
  }
  return out;
}

export function formatTime(time: number, zone: string, full = false) {
  try {
    return new Intl.DateTimeFormat(
      'zh-CN',
      full
        ? {
            timeZone: zone,
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            weekday: 'long',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          }
        : {
            timeZone: zone,
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          },
    ).format(time);
  } catch {
    return new Date(time).toLocaleString('zh-CN');
  }
}

export function ticks(start: number, end: number, zoom: number, zone: string) {
  const choices = [
    5, 15, 30, 60, 180, 360, 720, 1440, 2880, 10080, 43200, 129600, 259200,
    518400,
  ];
  const step =
    (choices.find((n) => n * zoom >= 90) ?? choices[choices.length - 1]) *
    MINUTE;
  const result: { time: number; label: string }[] = [];
  const nonOverlapping = () => {
    let right = -Infinity;
    return result.filter((tick) => {
      const left = ((tick.time - start) / MINUTE) * zoom + 5;
      if (left < right) return false;
      right =
        left +
        [...tick.label].reduce(
          (width, char) => width + (char.charCodeAt(0) > 255 ? 11 : 7),
          0,
        ) +
        8;
      return true;
    });
  };
  if (step >= 43200 * MINUTE) {
    const date = new TZDate(start, zone);
    const months =
      step >= 518400 * MINUTE
        ? 12
        : step >= 259200 * MINUTE
          ? 6
          : step >= 129600 * MINUTE
            ? 3
            : 1;
    date.setDate(1);
    date.setHours(0, 0, 0, 0);
    date.setMonth(Math.floor(date.getMonth() / months) * months);
    if (+date < start) date.setMonth(date.getMonth() + months);
    while (+date <= end && result.length < 200) {
      result.push({
        time: +date,
        label: new Intl.DateTimeFormat('zh-CN', {
          timeZone: zone,
          year: 'numeric',
          month: 'short',
        }).format(date),
      });
      date.setMonth(date.getMonth() + months);
    }
    return nonOverlapping();
  }
  const local = new TZDate(start, zone);
  local.setHours(0, 0, 0, 0);
  if (step >= 1440 * MINUTE) {
    const days = step / (1440 * MINUTE);
    while (+local < start) local.setDate(local.getDate() + days);
    while (+local <= end && result.length < 200) {
      result.push({
        time: +local,
        label: new Intl.DateTimeFormat('zh-CN', {
          timeZone: zone,
          month: 'short',
          day: 'numeric',
        }).format(local),
      });
      local.setDate(local.getDate() + days);
    }
    return nonOverlapping();
  }
  const clock = new Intl.DateTimeFormat('zh-CN', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  // Whole-hour divisions follow the project wall clock across daylight-saving changes.
  // Subhour ticks retain both occurrences of a repeated local hour.
  if (step > 60 * MINUTE) {
    while (+local <= end && result.length < 200) {
      for (let hour = 0; hour < 24; hour += step / (60 * MINUTE)) {
        const tick = new TZDate(+local, zone);
        tick.setHours(hour, 0, 0, 0);
        if (+tick >= start && +tick <= end && tick.getHours() === hour)
          result.push({ time: +tick, label: clock.format(tick) });
      }
      local.setDate(local.getDate() + 1);
    }
  } else {
    for (
      let t = +local + Math.ceil((start - +local) / step) * step;
      t <= end && result.length < 200;
      t += step
    )
      result.push({ time: t, label: clock.format(t) });
  }
  return nonOverlapping();
}
