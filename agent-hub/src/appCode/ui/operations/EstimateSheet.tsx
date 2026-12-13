import { Check, ChevronDown, ChevronRight, Pencil, X } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useOperations, type Text } from './shared';
import { editNumber, estimate, estimateFormat, lineTotals, parseNumber } from './estimateModel';
import type { EstimateLine, EstimateSheetProps, EstimateValues, Totals } from './estimateModel';

type Group = ReturnType<typeof estimate>;
type Numbers = ReturnType<typeof estimateFormat>;
type Field = keyof EstimateValues;
type Draft = Record<Field, string>;
interface View {
    t: Text;
    format: Numbers;
    labels: Record<Field, string>;
    locale: string;
    labour: boolean;
    busy: boolean;
    editing: string | null;
    edit?: (item: EstimateLine) => void;
    open?: (id: string) => void;
    cancel: () => void;
    apply: (item: EstimateLine, values: EstimateValues) => Promise<boolean>;
    closed: Set<string>;
    toggle: (key: string) => void;
}

function draftOf(item: EstimateLine, locale: string): Draft {
    return {
        quantity: editNumber(item.quantity, locale), unitCost: editNumber(item.unitCost, locale),
        hoursPerUnit: editNumber(item.hoursPerUnit ?? null, locale), hourlyRate: editNumber(item.hourlyRate ?? null, locale),
    };
}

function LineEditor({ item, view }: { item: EstimateLine; view: View }) {
    const { t, format, labels, locale, busy } = view;
    const [draft, setDraft] = useState(() => draftOf(item, locale));
    const [failed, setFailed] = useState(false);
    const get = (field: Field) => parseNumber(draft[field], locale);
    const values: EstimateValues = {
        quantity: get('quantity'), unitCost: get('unitCost'),
        ...(view.labour ? { hoursPerUnit: get('hoursPerUnit'), hourlyRate: get('hourlyRate') } : {}),
    };
    const total = lineTotals(values, format.digits).total;
    const blocked = busy || total === null;
    const save = async () => {
        if (blocked) return;
        setFailed(!await view.apply(item, values));
    };
    const key = (e: KeyboardEvent) => {
        if (busy || (e.key !== 'Escape' && e.key !== 'Enter')) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') view.cancel();
        else void save();
    };
    const input = (field: Field) => (
        <td className="bfo-number">
            <input type="text" inputMode="decimal" aria-label={labels[field] + ' · ' + item.title}
                aria-invalid={values[field] === null} value={draft[field]} disabled={busy} onKeyDown={key}
                onChange={e => setDraft({ ...draft, [field]: e.target.value })} />
        </td>
    );
    return <>
        <tr className="bfo-editing">
            <th scope="row">{item.title}<small>{item.unit}</small></th>
            {input('quantity')}{input('unitCost')}
            {view.labour && <>{input('hoursPerUnit')}{input('hourlyRate')}</>}
            <td className="bfo-number"><strong>{format.money(total)}</strong></td>
            <td className="bfo-actions">
                <button type="button" className="bfo-primary" disabled={blocked} aria-label={t('studio_operations.save', 'Save')} onClick={save}><Check size={16} aria-hidden /></button>
                <button type="button" disabled={busy} aria-label={t('studio_operations.cancel', 'Cancel')} onClick={view.cancel}><X size={16} aria-hidden /></button>
            </td>
        </tr>
        {(failed || total === null) && <tr><td colSpan={view.labour ? 7 : 5} className="bfo-alert"><span role="alert">
            {failed ? t('studio_operations.save_failed', 'Could not save this line. Check your changes and try again.')
                : t('studio_operations.invalid', 'Enter non-negative values with up to six decimal places and no thousands separator.')}
        </span></td></tr>}
    </>;
}

function Line({ item, totals, view }: { item: EstimateLine; totals: Totals; view: View }) {
    const { t, format, busy } = view;
    if (view.editing === item.id && view.edit) return <LineEditor item={item} view={view} />;
    const title = view.open ? <button className="bfo-link" disabled={busy} type="button" onClick={() => view.open?.(item.id)}>{item.title}</button> : item.title;
    return (
        <tr>
            <th scope="row">{title}<small>{item.unit}</small></th>
            <td className="bfo-number">{format.units(item.quantity)}</td>
            <td className="bfo-number">{format.price(item.unitCost)}</td>
            {view.labour && <>
                <td className="bfo-number">{format.units(item.hoursPerUnit ?? null)}</td>
                <td className="bfo-number">{format.price(item.hourlyRate ?? null)}</td>
            </>}
            <td className="bfo-number"><strong>{format.money(totals.total)}</strong></td>
            {view.edit && <td className="bfo-actions">
                {totals.total !== null && <button type="button" disabled={busy || !!view.editing} aria-label={t('studio_operations.edit', 'Edit') + ' · ' + item.title}
                    onClick={() => view.edit?.(item)}><Pencil size={14} aria-hidden /></button>}
            </td>}
        </tr>
    );
}

function GroupRows({ group, view }: { group: Group; view: View }) {
    const closed = view.closed.has(group.key);
    const Icon = closed ? ChevronRight : ChevronDown;
    return <>
        {group.level > 0 && <tr className="bfo-group" data-level={group.level}>
            <th scope="row" colSpan={view.labour ? 5 : 3}>
                <button type="button" aria-expanded={!closed} disabled={!!view.editing} onClick={() => view.toggle(group.key)}>
                    <Icon size={16} aria-hidden />{group.title} <small>{group.count}</small>
                </button>
            </th>
            <td className="bfo-number">{view.format.money(group.totals.total)}</td>
            {view.edit && <td />}
        </tr>}
        {!closed && <>
            {Array.from(group.groups.values(), child => <GroupRows key={'group:' + child.key} group={child} view={view} />)}
            {group.lines.map(({ item, totals }) => <Line key={'line:' + item.id} item={item} totals={totals} view={view} />)}
        </>}
    </>;
}

function TotalsBar({ totals, view, partial }: { totals: Totals; view: View; partial?: boolean }) {
    const { t, format } = view;
    return <>
        <div className="bfo-totals">
            {view.labour && <>
                <div>{t('studio_operations.material', 'Materials')}<strong>{format.money(totals.material)}</strong></div>
                <div>{t('studio_operations.hours', 'Hours')}<strong>{format.units(totals.hours)}</strong></div>
                <div>{t('studio_operations.labour', 'Labour')}<strong>{format.money(totals.labour)}</strong></div>
            </>}
            <div className="bfo-grand">{partial ? t('studio_operations.subtotal', 'Subtotal') : t('studio_operations.total', 'Total')}
                <strong>{format.money(totals.total)}</strong></div>
        </div>
        {partial && <p className="bfo-alert">{t('studio_operations.partial', 'Only loaded rows are included')}</p>}
        {totals.total === null && <p className="bfo-alert">{t('studio_operations.incomplete', 'Some values are unavailable. Affected totals are hidden.')}</p>}
    </>;
}

function useLineEdit({ lines, onChange, busy }: EstimateSheetProps) {
    const [selected, setSelected] = useState<EstimateLine | null>(null);
    const [saving, setSaving] = useState(false);
    const lock = useRef(false);
    const current = selected && lines.find(item => item.id === selected.id);
    // Do not carry a local change over a newer version of the row.
    const changed = selected && JSON.stringify(current) !== JSON.stringify(selected);
    const apply: View['apply'] = async (item, values) => {
        if (busy || changed || lock.current || !onChange) return false;
        lock.current = true;
        setSaving(true);
        try {
            if (await onChange({ id: item.id, ...values }) === false) return false;
            setSelected(null);
            return true;
        } catch {
            return false;
        } finally {
            lock.current = false;
            setSaving(false);
        }
    };
    return {
        busy: !!busy || saving, editing: changed ? null : selected?.id ?? null,
        edit: onChange ? setSelected : undefined, apply, changed, cancel: () => setSelected(null),
    };
}

function useGroups() {
    const [closed, setClosed] = useState(new Set<string>());
    const toggle = (key: string) => {
        const next = new Set(closed);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        setClosed(next);
    };
    return { closed, toggle };
}

export function EstimateSheet(props: EstimateSheetProps) {
    const { t, locale } = useOperations(props);
    const format = useMemo(() => estimateFormat(locale, props.currency), [locale, props.currency]);
    const model = useMemo(() => estimate(props.lines, format.digits), [props.lines, format.digits]);
    const labour = props.lines.some(row => row.hoursPerUnit !== undefined || row.hourlyRate !== undefined);
    const labels = {
        quantity: t('studio_operations.quantity', 'Quantity'), unitCost: t('studio_operations.unit_cost', 'Unit cost'),
        hoursPerUnit: t('studio_operations.hours_unit', 'Hours / unit'), hourlyRate: t('studio_operations.rate', 'Rate / hour'),
    };
    const edit = useLineEdit(props);
    const view: View = { ...useGroups(), ...edit, locale, t, format, labour, labels, open: props.onOpen };
    const title = t('studio_operations.estimate', 'Estimate');
    return (
        <section className="bfo bfo-estimate bfa-estimate_sheet__root" aria-label={title} aria-busy={view.busy}>
            <TotalsBar totals={model.totals} view={view} partial={props.partial} />
            {edit.changed && !edit.busy && <p role="alert" className="bfo-alert">{t('studio_operations.changed', 'The line has changed. Open it again to edit the latest version.')}</p>}
            {model.count > 0 ? <div className="bfo-scroll">
                <table aria-label={title}>
                    <thead><tr>
                        <th scope="col">{t('studio_operations.line', 'Description')}</th>
                        <th scope="col" className="bfo-number">{labels.quantity}</th>
                        <th scope="col" className="bfo-number">{labels.unitCost}</th>
                        {labour && <><th scope="col" className="bfo-number">{labels.hoursPerUnit}</th><th scope="col" className="bfo-number">{labels.hourlyRate}</th></>}
                        <th scope="col" className="bfo-number">{t('studio_operations.total', 'Total')}</th>
                        {view.edit && <th scope="col" aria-label={t('studio_operations.edit', 'Edit')} />}
                    </tr></thead>
                    <tbody><GroupRows group={model} view={view} /></tbody>
                </table>
            </div> : <p className="bfo-empty">{t('studio_operations.no_lines', 'No estimate lines yet.')}</p>}
        </section>
    );
}
