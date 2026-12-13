import { ListSearch } from './ListSearch';
import { AlertCircle, ArrowLeftRight, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { addDays, dateLabel, dayInZone, dayNumber, initials, useOperations, type Text } from './shared';
import { calendarDays, plan, overBudget } from './plannerModel';
import type { Assignment, Booking, DayLoad, Load, Resource, ResourcePlannerProps } from './plannerModel';

interface Context {
    t: Text;
    format: (n: number) => string;
    busy: boolean;
    open?: (id: string) => void;
    move?: (booking: Booking) => void;
    create?: ResourcePlannerProps['onCreate'];
    drag: (id: string | null) => void;
    drop: (resourceId: string, date: string) => void;
}

function loadText(load: Load, ctx: Context) {
    const { format, t } = ctx;
    const capacity = load.capacity === null ? '—' : format(load.capacity);
    return (load.unknown ? '—' : format(load.used)) + ' / ' + capacity + ' ' + t('studio_operations.hour_short', 'h');
}

function Person({ row, ctx }: { row: ReturnType<typeof plan>['rows'][number]; ctx: Context }) {
    const { resource, total } = row;
    const ratio = total.capacity ? total.used / total.capacity : (total.used ? 1 : 0);
    return (
        <th scope="row" className="bfo-member">
            <div className="bfo-who">
                <span className="bfo-avatar" aria-hidden>{initials(resource.name)}</span>
                <span><strong>{resource.name}</strong>{resource.subtitle && <small>{resource.subtitle}</small>}</span>
            </div>
            <div className="bfo-load" data-over={row.days.some(overBudget)}>
                {total.capacity !== null && !total.unknown && <meter min={0} max={1} value={Math.min(1, ratio)} aria-label={resource.name} />}
                <small>{loadText(total, ctx)}</small>
            </div>
        </th>
    );
}

function BookingCard({ booking, ctx }: { booking: Booking; ctx: Context }) {
    const draggable = !!ctx.move && !ctx.busy;
    const { t } = ctx;
    const hours = booking.hours != null && booking.hours >= 0 && Number.isFinite(booking.hours)
        ? ctx.format(booking.hours) + ' ' + t('studio_operations.hour_short', 'h') : '—';
    const content = <>
        <span className="bfo-booking-time">{[booking.start, hours].filter(Boolean).join(' · ')}</span>
        <strong>{booking.title}</strong>
        {booking.detail && <small>{booking.detail}</small>}
    </>;
    function start(e: DragEvent) {
        if (!draggable) return;
        ctx.drag(booking.id);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', '');
    }
    return (
        <div className="bfo-booking" data-tone={booking.tone || 'blue'} draggable={draggable} onDragStart={start} onDragEnd={() => ctx.drag(null)}>
            {ctx.open ? <button type="button" className="bfo-booking-content" disabled={ctx.busy} onClick={() => ctx.open?.(booking.id)}>
                {content}
            </button> : <div className="bfo-booking-content">{content}</div>}
            {ctx.move && <button type="button" className="bfo-reassign" disabled={ctx.busy} onClick={() => ctx.move?.(booking)}
                aria-label={t('studio_operations.move', 'Move') + ' · ' + booking.title}><ArrowLeftRight size={14} aria-hidden /></button>}
        </div>
    );
}

function Cell({ resource, day, ctx }: { resource: Resource; day: DayLoad; ctx: Context }) {
    const [active, setActive] = useState(false);
    const { t } = ctx;
    function dragOver(e: DragEvent) {
        if (ctx.busy || !ctx.move) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setActive(true);
    }
    return (
        <td className="bfo-slot" data-over={overBudget(day)} data-closed={day.capacity === 0} data-target={active}
            onDragOver={dragOver} onDragLeave={() => setActive(false)}
            onDrop={e => { e.preventDefault(); setActive(false); ctx.drop(resource.id, day.date); }}>
            <div className="bfo-slot-head">
                <small>{loadText(day, ctx)}</small>
                {overBudget(day) && <AlertCircle size={14} aria-label={t('studio_operations.over', 'Over capacity')} />}
                {ctx.create && <button type="button" disabled={ctx.busy} onClick={() => ctx.create?.({ resourceId: resource.id, date: day.date })}
                    aria-label={[t('studio_operations.add_booking', 'New booking'), resource.name, day.date].join(' · ')}>
                    <Plus size={14} aria-hidden />
                </button>}
            </div>
            {day.bookings.map(booking => <BookingCard key={booking.id} booking={booking} ctx={ctx} />)}
        </td>
    );
}

interface MoveProps {
    item: Booking;
    resources: readonly Resource[];
    ctx: Context;
    apply: (next: Assignment) => void;
    cancel: () => void;
}

function MoveBooking({ item, resources, ctx, apply, cancel }: MoveProps) {
    const focus = useRef<HTMLSelectElement>(null);
    useEffect(() => focus.current?.focus(), []);
    const [date, setDate] = useState(item.date);
    const [person, setPerson] = useState(item.resourceId);
    const { t } = ctx;
    const onKeyDown = (e: React.KeyboardEvent) => {
        if (!ctx.busy && e.key === 'Escape') { e.stopPropagation(); cancel(); }
    };
    const invalid = dayNumber(date) === null || (person === item.resourceId && date === item.date);
    return (
        <div className="bfo-move" role="group" aria-label={item.title}>
            <strong>{item.title}</strong>
            <label>{t('studio_operations.resource', 'Resource')}
                <select ref={focus} onKeyDown={onKeyDown} value={person} disabled={ctx.busy} onChange={e => setPerson(e.target.value)}>
                    {resources.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
            </label>
            <label>{t('studio_operations.date', 'Date')}
                <input type="date" onKeyDown={onKeyDown} value={date} disabled={ctx.busy} onChange={e => setDate(e.target.value)} />
            </label>
            <button type="button" className="bfo-primary" disabled={ctx.busy || invalid} onClick={() => apply({ date, id: item.id, resourceId: person })}>
                {t('studio_operations.move', 'Move')}
            </button>
            <button type="button" className="bfo-btn" disabled={ctx.busy} onClick={cancel}>{t('studio_operations.cancel', 'Cancel')}</button>
        </div>
    );
}

interface Period {
    count: number;
    anchor: string;
}

function usePlannerActions(props: ResourcePlannerProps) {
    const [moving, setMoving] = useState<string | null>(null);
    const [pending, setPending] = useState(false);
    const [failed, setFailed] = useState(false);
    const lock = useRef(false);
    const dragging = useRef<string | null>(null);
    const busy = !!props.busy || pending;
    const drag = (id: string | null) => { dragging.current = id; };
    const apply = async (next: Assignment) => {
        if (busy || lock.current || !props.onMove) return;
        const old = props.bookings.find(row => row.id === next.id);
        if (!old || (old.date === next.date && old.resourceId === next.resourceId)) return;
        if (!props.resources.some(r => r.id === next.resourceId) || dayNumber(next.date) === null) return;
        lock.current = true;
        setPending(true);
        setFailed(false);
        try {
            if (await props.onMove(next) === false) setFailed(true);
            else setMoving(null);
        } catch {
            setFailed(true);
        } finally {
            lock.current = false;
            setPending(false);
        }
    };
    const drop = (resourceId: string, date: string) => {
        if (dragging.current) void apply({ resourceId, date, id: dragging.current });
        drag(null);
    };
    const move = props.onMove ? (booking: Booking) => { setFailed(false); setMoving(booking.id); } : undefined;
    return { selected: props.bookings.find(row => row.id === moving), busy, drag, drop, move, apply, failed, cancel: () => { setMoving(null); setFailed(false); } };
}

function Summary({ model, ctx, partial, filtered }: { model: ReturnType<typeof plan>; ctx: Context; partial?: boolean; filtered: boolean }) {
    const { t } = ctx;
    return (
        <div className="bfo-summary" aria-live="polite">
            {filtered && <strong>{t('studio_operations.all_resources', 'All resources')}</strong>}
            <span><strong>{model.visible}</strong> {t('studio_operations.bookings', 'bookings')}</span>
            <span>{t('studio_operations.planned', 'Scheduled')} <strong>{loadText(model.total, ctx)}</strong></span>
            <span className={model.conflicts ? 'bfo-alert' : ''}>
                {t('studio_operations.over', 'Over capacity')} <strong>{model.conflicts}</strong>
            </span>
            {model.skipped > 0 && <span className="bfo-alert">{t('studio_operations.unassigned', 'Unmatched bookings')} · {model.skipped}</span>}
            {partial && <span className="bfo-alert">{t('studio_operations.partial', 'Only loaded rows are included')}</span>}
        </div>
    );
}

function PeriodChooser({ days, locale, today, t, change }: {
    days: string[]; locale: string; today: string; t: Text; change: (range: Period) => void;
}) {
    const count = days.length;
    const jump = (direction: number) => change({ count, anchor: addDays(days[0], direction * (count === 1 ? 1 : 7)) });
    const first = dateLabel(days[0], locale, { day: 'numeric', month: 'short', ...(count === 1 ? { year: 'numeric' } : {}) });
    const last = dateLabel(days[count - 1], locale, { day: 'numeric', month: 'short', year: 'numeric' });
    return (
        <div className="bfo-period">
            <button type="button" aria-label={t('studio_operations.previous', 'Previous period')} onClick={() => jump(-1)}><ChevronLeft size={17} aria-hidden /></button>
            <strong aria-live="polite">{count > 1 ? first + ' – ' + last : first}</strong>
            <button type="button" aria-label={t('studio_operations.next', 'Next period')} onClick={() => jump(1)}><ChevronRight size={17} aria-hidden /></button>
            <button type="button" className="bfo-btn" onClick={() => change({ anchor: today, count })}>{t('studio_operations.today', 'Today')}</button>
            <select aria-label={t('studio_operations.period', 'Period')} value={count} onChange={e => change({ anchor: days[0], count: Number(e.target.value) })}>
                <option value="1">{t('studio_operations.day', 'Day')}</option>
                <option value="5">{t('studio_operations.workweek', 'Work week')}</option>
                <option value="7">{t('studio_operations.week', 'Full week')}</option>
            </select>
        </div>
    );
}

function usePeriod(props: ResourcePlannerProps) {
    const today = dayInZone(new Date(), props.timeZone);
    const start = props.startDate && dayNumber(props.startDate) !== null ? props.startDate : today;
    const [range, setRange] = useState<Period | null>(null);
    const { anchor, count } = range || { anchor: start, count: props.days || 5 };
    const days = useMemo(() => calendarDays(anchor, count), [anchor, count]);
    const change = (next: Period) => {
        setRange(next);
        const dates = calendarDays(next.anchor, next.count);
        props.onRangeChange?.(dates[0], dates[dates.length - 1]);
    };
    return { today, days, change };
}

function filterResources(resources: readonly Resource[], search: string) {
    const term = search.trim().toLocaleLowerCase();
    return resources.filter(resource => [resource.name, resource.subtitle].join(' ').toLocaleLowerCase().includes(term));
}

export function ResourcePlanner(props: ResourcePlannerProps) {
    const { t, locale } = useOperations(props);
    const [search, setSearch] = useState('');
    const actions = usePlannerActions(props);
    const { today, days, change } = usePeriod(props);
    const numeric = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const ctx: Context = { ...actions, t, format: numeric.format, open: props.onOpen, create: props.onCreate };
    const model = useMemo(() => plan(props.resources, props.bookings, days), [props.resources, props.bookings, days]);
    const shown = new Set(filterResources(props.resources, search).map(r => r.id));
    const find = t('studio_operations.search_resources', 'Find a resource');
    return (
        <section className="bfo bfo-planner bfa-resource_planner__root" aria-label={t('studio_operations.planner', 'Resource planner')} aria-busy={actions.busy}>
            <div className="bfo-tools">
                <PeriodChooser days={days} today={today} locale={locale} t={t} change={change} />
                <ListSearch t={t} label={find} value={search} set={setSearch} />
            </div>
            <Summary filtered={shown.size < props.resources.length} model={model} ctx={ctx} partial={props.partial} />
            {actions.move && actions.selected && <MoveBooking key={actions.selected.id} item={actions.selected} resources={props.resources}
                ctx={ctx} apply={actions.apply} cancel={actions.cancel} />}
            {actions.failed && <p className="bfo-alert" role="alert">{t('studio_operations.move_failed', 'Could not move this booking. Review the current schedule and try again.')}</p>}
            {shown.size ? <div className="bfo-scroll" role="region" aria-label={t('studio_operations.schedule', 'Schedule')}>
                <table data-days={days.length}>
                    <thead><tr>
                        <th scope="col">{t('studio_operations.resource', 'Resource')}</th>
                        {days.map((day, i) => <th scope="col" key={day} aria-current={day === today ? 'date' : undefined}>
                            {dateLabel(day, locale, { weekday: 'short', day: 'numeric', month: 'short' })}
                            <small>{loadText(model.totals[i], ctx)}</small>
                        </th>)}
                    </tr></thead>
                    <tbody>{model.rows.filter(row => shown.has(row.resource.id)).map(row => (
                        <tr key={row.resource.id}>
                            <Person row={row} ctx={ctx} />
                            {row.days.map(day => <Cell key={day.date} day={day} ctx={ctx} resource={row.resource} />)}
                        </tr>
                    ))}</tbody>
                </table>
            </div> : <p className="bfo-empty">{t('studio_operations.no_resource', 'No resources found.')}</p>}
        </section>
    );
}
