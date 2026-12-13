import { ResourcePlanner } from '@/appCode/ui/operations/ResourcePlanner';
import type { Assignment, Booking, Resource, Slot } from '@/appCode/ui/operations/plannerModel';
import { numberOf } from '@/appCode/ui/operations/shared';
import { usePagedSource, withPager } from '../pagedSource';
import { walkPath } from '../resolveBinding';
import type { BindingInput } from '../resolveBinding.types';
import type { NodeProps } from './appNode.types';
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

export default function AppResourcePlanner({ node }: NodeProps<PlannerProps>) {
    const p = node.props || {};
    const { common, paged, rows, invalid, active, change, send, format } = useOperationSource(node);
    const people = usePagedSource(node.type, p.resources, p.pagination);
    const roster = records(people.result.value, p.resourceKey);
    const partial = common.partial || incomplete(people.paging) || roster.invalid;
    const onMove = active && node.onCardMove ? (next: Assignment) =>
        change(node.onCardMove, next.id, { date: next.date, resourceId: next.resourceId, value: next.resourceId }) : undefined;
    const onCreate = active && node.onClick ? (slot: Slot) => { void send(node.onClick, { ...slot }); } : undefined;
    const days = p.days === '1' ? 1 : p.days === '7' ? 7 : 5;
    return withPager(paged, withPager(people, readNotice(paged.result) || readNotice(people.result) || (
        <><IdentifierWarning invalid={invalid || roster.invalid} />
        <ResourcePlanner {...common} partial={partial} days={days} timeZone={format?.timeZone} startDate={p.startDate}
            resources={Array.from(roster.rows, ([id, row]) => readResource(row, id, p))}
            bookings={Array.from(rows, ([id, row]) => readBooking(row, id, p))}
            onMove={onMove} onCreate={onCreate} /></>
    )));
}
