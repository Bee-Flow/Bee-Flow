import { useState } from 'react';
import { countFilterLeaves, filterDepth, MAX_FILTER_CLAUSES, MAX_FILTER_DEPTH } from '@shared/expr/filterGroups.mjs';
import { ResourcePlanner } from '@/appCode/ui/operations/ResourcePlanner';
import { calendarDays, periodSize } from '@/appCode/ui/operations/plannerModel';
import type { Assignment, Booking, Resource, Slot } from '@/appCode/ui/operations/plannerModel';
import { dayInZone, dayNumber, numberOf } from '@/appCode/ui/operations/shared';
import { useAppFormat } from '../appFormat';
import { useDataContext } from '../DataContext';
import { isPageableSource, paginationModeOf } from '../pagination';
import { usePagedSource, withPager } from '../pagedSource';
import { walkPath } from '../resolveBinding';
import type { BindingInput } from '../resolveBinding.types';
import type { NodeProps } from './appNode.types';
import { useHasQueryClient } from './comboBox';
import { incomplete, IdentifierWarning, readNotice, records, text, tone, useOperationSource, type Row, type SourceProps } from './operationSource';

interface PlannerProps extends SourceProps {
    resources?: BindingInput;
    resourceIdKey?: string;
    dateKey?: string;
    hoursKey?: string;
    startKey?: string;
    detailKey?: string;
    toneKey?: string;
    resourceKey?: string;
    nameKey?: string;
    subtitleKey?: string;
    capacityKey?: string;
    availabilityKey?: string;
    startDate?: string;
    days?: string;
}

function readBooking(row: Row, id: string, p: PlannerProps): Booking {
    return {
        id, title: text(row, p.titleKey || 'title') || '—',
        resourceId: text(row, p.resourceIdKey || 'resourceId'),
        date: text(row, p.dateKey || 'date'), hours: numberOf(text(row, p.hoursKey || 'hours')),
        start: text(row, p.startKey ?? 'start'), detail: text(row, p.detailKey ?? 'detail'), tone: tone(row, p.toneKey ?? 'tone'),
    };
}

function readResource(row: Row, id: string, p: PlannerProps): Resource {
    const calendar = p.availabilityKey ? walkPath(row, p.availabilityKey) : undefined;
    const availability = calendar && typeof calendar === 'object' && !Array.isArray(calendar) ? calendar as Record<string, number> : undefined;
    return {
        id, name: text(row, p.nameKey || 'name') || '—', subtitle: text(row, p.subtitleKey ?? 'subtitle'),
        capacity: p.capacityKey ? numberOf(text(row, p.capacityKey)) : undefined, availability,
    };
}

/** Apply the period before paging. Preserve every authored clause, including a top-level
 * OR. If wrapping it would exceed a compiler limit, keep the original paged read. */
export function bookingsForDates(source: BindingInput, field: string, dates: string[]): BindingInput {
    if (!isPageableSource(source) || field.includes('.') || !dates.length) return source;
    const filters = source.filter ?? [];
    if (!Array.isArray(filters) || countFilterLeaves(filters) >= MAX_FILTER_CLAUSES) return source;
    const wrap = filters.length > 1 && source.match === 'any';
    if (wrap && filterDepth(filters) >= MAX_FILTER_DEPTH) return source;
    const clauses = wrap ? [{ any: filters }] : filters;
    return { ...source, match: 'all', filter: [...clauses, { field, op: 'in', value: dates }] };
}

function useBookings(p: PlannerProps) {
    const { appId } = useDataContext();
    const client = useHasQueryClient();
    const format = useAppFormat();
    const [range, setRange] = useState<{ start: string; size: number } | null>(null);
    const initial = p.startDate && dayNumber(p.startDate) !== null ? p.startDate : dayInZone(new Date(), format?.timeZone);
    const startDate = range?.start ?? initial;
    const days = periodSize(range?.size ?? p.days);
    const onRangeChange = (start: string, end: string) => {
        const from = dayNumber(start);
        const to = dayNumber(end);
        if (from !== null && to !== null) setRange({ start, size: 1 + (to - from) / 86400000 });
    };
    const source = client && appId && paginationModeOf('resource_planner', p.pagination)
        ? bookingsForDates(p.source, p.dateKey || 'date', calendarDays(startDate, days)) : p.source;
    return { source, startDate, days, onRangeChange };
}

export default function AppResourcePlanner({ node }: NodeProps<PlannerProps>) {
    const p = node.props || {};
    const { source, ...period } = useBookings(p);
    const { common, paged, rows, invalid, active, change, send, format } = useOperationSource(node, source);
    const people = usePagedSource(node.type, p.resources, p.pagination);
    const roster = records(people.result.value, p.resourceKey);
    const partial = common.partial || incomplete(people.paging) || roster.invalid;
    const onMove = active && node.onCardMove ? (next: Assignment) =>
        change(node.onCardMove, next.id, { date: next.date, resourceId: next.resourceId, value: next.resourceId }) : undefined;
    const onCreate = active && node.onClick ? (slot: Slot) => { void send(node.onClick, { ...slot }); } : undefined;
    const notice = readNotice(paged.result) || readNotice(people.result);
    return withPager(paged, withPager(people, (
        <><IdentifierWarning invalid={invalid || roster.invalid} />
        <ResourcePlanner {...common} {...period} partial={partial} timeZone={format?.timeZone} notice={notice}
            resources={Array.from(roster.rows, ([id, row]) => readResource(row, id, p))}
            bookings={Array.from(rows, ([id, row]) => readBooking(row, id, p))}
            onMove={onMove} onCreate={onCreate} /></>
    ), common.translate('studio_operations.pages_resources', 'Resources')), common.translate('studio_operations.pages_jobs', 'Bookings'));
}
