import { controlPart } from '../controlPart';
import { ListSearch } from './ListSearch';
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { dateLabel, dayInZone, dayNumber, initials, useOperations, type Text } from './shared';
import { filterLabels, workList, type QueueFilter, type Order, type WorkQueueProps, type WorkItem } from './queueModel';

function useQueueAction({ busy, onAction, onOpen, actionLabel }: WorkQueueProps, t: Text) {
    const [pending, setPending] = useState(false);
    const [failed, setFailed] = useState(false);
    const lock = useRef(false);
    async function apply(id: string) {
        if (busy || !onAction || lock.current) return;
        lock.current = true;
        setPending(true);
        setFailed(false);
        try {
            if (await onAction(id) === false) setFailed(true);
        } catch {
            setFailed(true);
        } finally {
            lock.current = false;
            setPending(false);
        }
    }
    const [expanded, setExpanded] = useState<string | null>(null);
    const toggle = (id: string) => setExpanded(id === expanded ? null : id);
    return {
        label: actionLabel || t('studio_operations.finish', 'Complete'),
        apply: onAction ? apply : undefined, busy: !!busy || pending, failed, open: onOpen, expanded, toggle,
    };
}
type Context = ReturnType<typeof useQueueAction> & { locale: string; t: Text; today: string };

function columns(t: Text, props: WorkQueueProps) {
    const all: [Order, string][] = [
        ['title', t('studio_operations.task', 'Task')], ['priority', t('studio_operations.priority', 'Priority')],
        ['assignee', t('studio_operations.assignee', 'Assigned to')], ['status', t('studio_operations.status', 'Status')],
        ['due', t('studio_operations.due', 'Due date')],
    ];
    return all.filter(([key]) => key === 'title' || props.items.some(item => item[key]));
}

function QueueHead({ fields, sort, reverse, change, ctx }: {
    fields: [Order, string][]; sort: Order; reverse: boolean; change: (field: Order) => void; ctx: Context;
}) {
    return <thead><tr>
        {fields.map(([field, label]) => {
            const direction = reverse ? 'descending' : 'ascending';
            const Arrow = sort === field ? (reverse ? ArrowDown : ArrowUp) : ArrowUpDown;
            return <th scope="col" key={field} aria-sort={sort === field ? direction : 'none'}>
                <button type="button" onClick={() => change(field)}>{label}<Arrow size={13} aria-hidden /></button>
            </th>;
        })}
        {ctx.apply && <th scope="col" aria-label={ctx.label} />}
    </tr></thead>;
}

function Task({ item, ctx }: { item: WorkItem; ctx: Context }) {
    const expanded = item.id === ctx.expanded;
    const Icon = expanded ? ChevronDown : ChevronRight;
    const { t } = ctx;
    return (
        <th scope="row" className="bfo-task" data-tone={item.done ? 'teal' : item.tone || 'blue'}>
            <div>
                {item.description && <button type="button" aria-expanded={expanded} onClick={() => ctx.toggle(item.id)}
                    aria-label={t('studio_operations.details', 'Details') + ' · ' + item.title}><Icon size={16} aria-hidden /></button>}
                <span>
                    {ctx.open ? <button className="bfo-link" disabled={ctx.busy} type="button" onClick={() => ctx.open?.(item.id)}>{item.title}</button> : <strong>{item.title}</strong>}
                    {item.detail && <small>{item.detail}</small>}
                </span>
            </div>
        </th>
    );
}

function QueueCell({ item, when, field, ctx }: { item: WorkItem; when: QueueFilter; field: Order; ctx: Context }) {
    const { locale, today, t } = ctx;
    const value = item[field];
    if (field === 'title') return <Task item={item} ctx={ctx} />;
    if (!value) return <td>—</td>;
    if (field === 'due') {
        const year = value.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric';
        const label = value === today ? t('studio_operations.today', 'Today') : dateLabel(value, locale, { day: 'numeric', month: 'short', year });
        return <td className={when === 'late' ? 'bfo-alert' : ''}><time dateTime={value}>{label}</time></td>;
    }
    if (field === 'assignee') return <td><span className="bfo-who"><span aria-hidden className="bfo-avatar">{initials(value)}</span>{value}</span></td>;
    if (field === 'status') return <td><span className="bfo-badge" data-tone={item.done ? 'teal' : item.tone || 'blue'}>{value}</span></td>;
    return <td data-field="priority">{value}</td>;
}

function QueueRow({ entry, ctx, fields }: {
    entry: { item: WorkItem; when: QueueFilter }; ctx: Context; fields: [Order, string][];
}) {
    const { item } = entry;
    return <>
        <tr className="bfo-queue-item">
            {fields.map(([field]) => <QueueCell key={field} field={field} ctx={ctx} {...entry} />)}
            {ctx.apply && <td className="bfo-do">
                {!item.done && <button type="button" className="bfo-btn" disabled={ctx.busy} onClick={() => ctx.apply?.(item.id)}
                    aria-label={ctx.label + ' · ' + item.title}><Check size={14} aria-hidden />{ctx.label}</button>}
            </td>}
        </tr>
        {ctx.expanded === item.id && item.description && <tr><td className="bfo-description" colSpan={fields.length + Number(!!ctx.apply)}>{item.description}</td></tr>}
    </>;
}

export function WorkQueue(props: WorkQueueProps) {
    const { t, locale } = useOperations(props);
    const today = props.today && dayNumber(props.today) !== null ? props.today : dayInZone(new Date(), props.timeZone);
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState<QueueFilter>(props.initialFilter || 'open');
    const [order, setOrder] = useState<{ sort: Order; reverse: boolean }>({ sort: 'due', reverse: false });
    const ctx = { ...useQueueAction(props, t), t, locale, today };
    const { rows, counts } = useMemo(() => workList(props.items, today, search, filter, order),
        [props.items, today, search, filter, order]);
    const change = (sort: Order) => setOrder({ sort, reverse: order.sort === sort && !order.reverse });
    const fields = columns(t, props);
    const find = t('studio_operations.search_work', 'Find a task');
    const name = t('studio_operations.queue', 'Work queue');
    return (
        <section {...controlPart(props)} className="bfo bfo-queue bfa-work_queue__root" aria-label={name} aria-busy={ctx.busy}>
            <div className="bfo-tools">
                <div className="bfo-filters">
                    {filterLabels(t).map(([key, label]) => <button key={key} type="button" data-filter={key}
                        aria-pressed={key === filter} onClick={() => setFilter(key)}>{label} <small>{counts[key]}</small></button>)}
                </div>
                <ListSearch t={t} label={find} value={search} set={setSearch} />
            </div>
            {props.partial && <p className="bfo-alert">{t('studio_operations.partial', 'Only loaded rows are included')}</p>}
            {ctx.failed && <p className="bfo-alert" role="alert">{t('studio_operations.task_failed', 'The action did not finish. Check the task and try again.')}</p>}
            {rows.length ? <div className="bfo-scroll">
                <table aria-label={name}>
                    <QueueHead fields={fields} ctx={ctx} {...order} change={change} />
                    <tbody>{rows.map(entry => <QueueRow ctx={ctx} key={entry.item.id} fields={fields} entry={entry} />)}</tbody>
                </table>
            </div> : <p className="bfo-empty">{t('studio_operations.no_work', 'No tasks match this view.')}</p>}
        </section>
    );
}
