import type { Completion, OperationProps, Tone } from './shared';
import { addDays, dayNumber, numberOf } from './shared';

export interface Resource {
    id: string;
    name: string;
    subtitle?: string;
    /** Hours per working day. Zero explicitly marks an unavailable resource. */
    capacity?: number | null;
    availability?: Readonly<Record<string, number>>;
}
export interface Booking {
    id: string;
    title: string;
    date: string;
    resourceId: string;
    hours: number | null;
    start?: string;
    detail?: string;
    tone?: Tone;
}
export interface Slot { resourceId: string; date: string }
export interface Assignment extends Slot { id: string }
export type PeriodSize = 1 | 5 | 7 | 'month';
export interface ResourcePlannerProps extends OperationProps {
    resources: readonly Resource[];
    bookings: readonly Booking[];
    startDate?: string;
    timeZone?: string;
    days?: PeriodSize;
    onMove?: (change: Assignment) => Completion;
    onCreate?: (slot: Slot) => void;
    onOpen?: (id: string) => void;
    onRangeChange?: (from: string, to: string) => void;
}

export interface Load {
    used: number;
    capacity: number | null;
    unknown: boolean;
}

export interface DayLoad extends Load {
    date: string;
    bookings: Booking[];
}

export function calendarDays(anchor: string, count: number | 'month') {
    if (count === 'month') {
        const first = anchor.slice(0, 7) + '-01';
        const end = new Date(dayNumber(first) ?? 0);
        end.setUTCMonth(end.getUTCMonth() + 1, 0);
        return Array.from({ length: end.getUTCDate() }, (_, i) => addDays(first, i));
    }
    const day = new Date(dayNumber(anchor) ?? 0).getUTCDay();
    const first = count === 1 ? anchor : addDays(anchor, -((day + 6) % 7));
    return Array.from({ length: count }, (_, i) => addDays(first, i));
}

export function periodSize(count: string | number | undefined): PeriodSize {
    if (count === 'month' || Number(count) >= 28) return 'month';
    if (Number(count) === 1) return 1;
    return Number(count) === 7 ? 7 : 5;
}

export function adjacentPeriod(first: string, count: PeriodSize, direction: number) {
    if (count !== 'month') return addDays(first, direction * (count === 1 ? 1 : 7));
    const date = new Date(dayNumber(first) ?? 0);
    date.setUTCMonth(date.getUTCMonth() + direction, 1);
    return date.toISOString().slice(0, 10);
}

function forDay(date: string, resource: Resource): DayLoad {
    const special = resource.availability;
    const weekend = new Date(dayNumber(date) ?? 0).getUTCDay() % 6 === 0;
    const fallback = resource.capacity === undefined ? 8 : resource.capacity;
    const raw = special && Object.hasOwn(special, date) ? special[date] : (weekend ? 0 : fallback);
    const capacity = numberOf(raw);
    return { date, bookings: [], used: 0, capacity: capacity !== null && capacity >= 0 ? capacity : null, unknown: false };
}

const emptyLoad = (): Load => ({ used: 0, capacity: 0, unknown: false });

function mergeLoad(total: Load, item: Load) {
    total.used += item.used;
    total.capacity = total.capacity === null || item.capacity === null ? null : total.capacity + item.capacity;
    total.unknown ||= item.unknown;
}

export function overBudget(load: Load) {
    return load.capacity !== null && load.used - load.capacity > 1e-8;
}

function recordHours(cell: DayLoad, booking: Booking) {
    cell.bookings.push(booking);
    const hours = numberOf(booking.hours);
    if (hours === null || hours < 0) cell.unknown = true;
    else cell.used += hours;
}

/** One pass over bookings, then resources × days. Keep missing references visible as a warning, never as invented people. */
export function plan(resources: readonly Resource[], bookings: readonly Booking[], days: string[]) {
    const totals = days.map(emptyLoad);
    const rows = resources.map(resource => ({
        resource, days: days.map(date => forDay(date, resource)), total: emptyLoad(),
    }));
    const byId = new Map(rows.map(row => [row.resource.id, row]));
    const columns = new Map(days.map((date, index) => [date, index]));
    let skipped = 0;
    let visible = 0;
    for (const booking of bookings) {
        const col = columns.get(booking.date);
        if (col === undefined) {
            if (dayNumber(booking.date) === null) skipped++;
            continue;
        }
        const row = byId.get(booking.resourceId);
        if (!row) { skipped++; continue; }
        recordHours(row.days[col], booking);
        visible++;
    }
    const total = emptyLoad();
    let conflicts = 0;
    for (const row of rows) {
        row.days.forEach((cell, i) => {
            cell.bookings.sort((a, b) => String(a.start || '').localeCompare(b.start || ''));
            mergeLoad(totals[i], cell);
            mergeLoad(row.total, cell);
            if (overBudget(cell)) conflicts++;
        });
        mergeLoad(total, row.total);
    }
    return { rows, totals, total, conflicts, skipped, visible };
}
