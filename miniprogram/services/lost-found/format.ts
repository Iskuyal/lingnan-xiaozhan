import { TIME_SLOT_OPTIONS, TimeRange, TimeSlot } from './types';

/** Format public dates as display text without timezone conversion. */
export function formatPostTime(range: TimeRange, slot: TimeSlot, shortSameDay = true): string {
  const { start, end } = range;
  const shortDay = shortSameDay && start === end && /^\d{4}-\d{2}-\d{2}$/.test(start);
  const date = start && end && start !== end ? `${start} ~ ${end}` : shortDay ? start.slice(5) : start || end;
  const slotLabel = slot === 'all' ? '' : (TIME_SLOT_OPTIONS.find((option) => option.value === slot)?.label ?? '');
  return [date, slotLabel].filter(Boolean).join(' ');
}
