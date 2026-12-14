/**
 * Changing a saved source by hand, in its panel's Settings tab: its name, how often it loads (not
 * for an uploaded file, which never changes), and per column its type, how it writes dates and
 * numbers, and whether it is personal data. One save; the server checks it as the builder's tool
 * does. Only what the owner changed is sent, laid over the source as it is at the moment of saving,
 * so a change the builder made meanwhile to another column stays. A column whose name says it holds
 * personal data is shown as found and cannot be unmarked, as in the wizard. A changed type changes
 * the column in the table; the saved message says how many values could not be read as the new type.
 */
import { useEffect, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { Checkbox, Select, TextField } from '@/ui/fields';
import type { SettingsSaved, SourceSettings, SourceView, ValueFormat, WarehouseApi } from '@/api/studioWarehouse';
import Labeled from './Labeled';
import ScheduleField from './ScheduleField';
import { dateOrderText, decimalText, personalKindText, refusalText, typeText } from './sourcesModel';
import { FRESHNESS_MAX_MINUTES, MAX_PERSONAL, SCHEDULE_MINUTES, WIZARD_FIELD_TYPES, invalidInterval, polls } from './sourceWizardModel';
import { useWarehouseChange } from './warehouseQueries';

type T = ReturnType<typeof useTranslation>['t'];

/** A column as the form keeps it; `found`: the kind its name says (it stays personal). */
export type Column = { key: string; type: string; format?: ValueFormat; marked: boolean; found?: string };

/** The source as it is now: what the owner's changes are laid over. */
type Current = { formats: Record<string, ValueFormat>; subjectFields: readonly string[] };

export interface SourceSettingsFormProps {
    api: WarehouseApi;
    appId: string;
    source: SourceView;
    minimum?: number;
    onDirty?: (dirty: boolean) => void;
    fields: ReadonlyArray<{ key: string; type: string }>;
    subjectFields: readonly string[];
    /** The columns whose name says they hold personal data, with the kind. */
    personalByName?: Readonly<Record<string, string>>;
    disabled: boolean;
}

const sameFormat = (a: ValueFormat | undefined, b: ValueFormat | undefined) => (a?.date ?? '') === (b?.date ?? '') && (a?.decimal ?? '') === (b?.decimal ?? '');
const hasFormat = (f: ValueFormat | undefined): f is ValueFormat => !!f && !!(f.date || f.decimal);

/** The formats to send: the current ones with the columns whose format the owner changed; undefined when none changed. */
function formatsOf(start: readonly Column[], columns: readonly Column[], current: Current): Record<string, ValueFormat> | undefined {
    const changed = columns.filter((c, i) => !sameFormat(c.format, start[i]?.format));
    if (!changed.length) return undefined;
    const out: Record<string, ValueFormat> = { ...current.formats };
    for (const c of changed) { if (hasFormat(c.format)) out[c.key] = c.format; else delete out[c.key]; }
    return out;
}

/** The subject fields to send: the current ones with the owner's marks and unmarks; undefined when none changed. */
function subjectFieldsOf(start: readonly Column[], columns: readonly Column[], current: Current): string[] | undefined {
    const changed = columns.filter((c, i) => !c.found && c.marked !== start[i]?.marked);
    if (!changed.length) return undefined;
    const out = new Set(current.subjectFields);
    for (const c of changed) { if (c.marked) out.add(c.key); else out.delete(c.key); }
    return [...out];
}

/** What the form sends: only what the owner changed since opening or saving successfully (`start`), over the source as it is now. */
export function settingsOf(source: SourceView, start: { name: string; every: string; fresh?: string; columns: readonly Column[] }, now: { name: string; every: string; fresh?: string; columns: readonly Column[] }, current: Current): SourceSettings {
    const minutes = now.every.trim() === '' ? null : Number(now.every);
    const fields = now.columns.filter((c, i) => c.type !== start.columns[i]?.type).map((c) => ({ key: c.key, type: c.type }));
    const formats = formatsOf(start.columns, now.columns, current);
    const subjectFields = subjectFieldsOf(start.columns, now.columns, current);
    return {
        ...(now.name.trim() && now.name.trim() !== start.name ? { name: now.name.trim() } : {}),
        ...(polls(source) && now.every.trim() !== start.every.trim() ? { everyMinutes: minutes } : {}),
        ...((now.fresh ?? '').trim() !== (start.fresh ?? '').trim() ? { freshnessMinutes: (now.fresh ?? '').trim() === '' ? null : Number(now.fresh) } : {}),
        ...(fields.length ? { fields } : {}), ...(formats ? { formats } : {}), ...(subjectFields ? { subjectFields } : {}),
    };
}

/** The sentence after a save: what the new types did to the table, when a type changed. */
export function savedText(out: SettingsSaved | undefined, t: T): string {
    const retyped = out?.retyped ?? [];
    if (!retyped.length) return t('studio_warehouse.settings.saved', 'The source is saved. The next load uses the new settings.');
    const columns = retyped.map((r) => r.field).join(', ');
    const cleared = retyped.reduce((n, r) => n + r.cleared, 0);
    return cleared
        ? t('studio_warehouse.settings.retyped_cleared', 'The source is saved and the type of {columns} is changed in the table. {n} values could not be read as the new type: they are empty until the source loads them again.', { columns, n: cleared })
        : t('studio_warehouse.settings.retyped', 'The source is saved and the type of {columns} is changed in the table. Every value was kept.', { columns });
}

/** What the form starts from: the source's name, schedule and goal, and each column with its format and whether it is marked personal. */
function startOf(source: SourceView, fields: SourceSettingsFormProps['fields'], subjectFields: readonly string[], personalByName: Readonly<Record<string, string>>) {
    return {
        name: source.name, every: source.everyMinutes ? String(source.everyMinutes) : '', fresh: source.freshness?.targetMinutes ? String(source.freshness.targetMinutes) : '',
        columns: fields.map((f): Column => ({ ...f, format: source.formats?.[f.key], marked: subjectFields.includes(f.key) || !!personalByName[f.key], ...(personalByName[f.key] ? { found: personalByName[f.key] } : {}) })),
    };
}

/** A goal that is not empty and not a whole number of minutes in range. */
const badGoal = (text: string): boolean => text.trim() !== '' && !(Number.isInteger(Number(text)) && Number(text) >= 1 && Number(text) <= FRESHNESS_MAX_MINUTES);

export default function SourceSettingsForm({ api, appId, source, fields, subjectFields, personalByName = {}, minimum = 1, onDirty, disabled }: SourceSettingsFormProps) {
    const { t } = useTranslation();
    const [start, setStart] = useState(() => startOf(source, fields, subjectFields, personalByName));
    const [name, setName] = useState(start.name);
    const [every, setEvery] = useState(start.every);
    const [fresh, setFresh] = useState(start.fresh);
    const badFresh = badGoal(fresh);
    const [columns, setColumns] = useState<Column[]>(start.columns);
    const save = useWarehouseChange(appId, (s: SourceSettings) => api.settings(appId, source.id, s));
    const min = Math.max(minimum, source.groupSchedule?.minutes ?? 1);
    const badEvery = polls(source) && invalidInterval(every, min);
    const current: Current = { formats: source.formats ?? {}, subjectFields };
    const tooMany = (subjectFieldsOf(start.columns, columns, current)?.length ?? 0) > MAX_PERSONAL;
    const patch = (key: string, p: Partial<Column>) => setColumns((cs) => cs.map((c) => (c.key === key ? { ...c, ...p } : c)));
    const changes = settingsOf(source, start, { name, every, fresh, columns }, current);
    const dirty = Object.keys(changes).length > 0;
    useEffect(() => onDirty?.(dirty), [dirty, onDirty]);
    const reset = () => { setName(start.name); setEvery(start.every); setFresh(start.fresh); setColumns(start.columns); };
    const onSave = () => save.mutate(changes, {
        onSuccess: (out) => { setStart({ name: name.trim() || start.name, every, fresh, columns }); toast.success(savedText(out, t)); },
        onError: (e) => toast.error(refusalText(e, t)),
    });
    return (
        <section className="studio-source-form flex flex-col gap-2" aria-label={t('studio_warehouse.settings.title', 'Change the source')}>
            <h3 className="text-xs font-medium text-[var(--text-primary)]">{t('studio_warehouse.settings.title', 'Change the source')}</h3>
            <Labeled label={t('studio_warehouse.wizard.name', 'Name')}>{(id) => <TextField id={id} value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} />}</Labeled>
            {polls(source) && <ScheduleField value={every} minimum={min} group={source.groupSchedule} onChange={setEvery} disabled={disabled} />}
            <FreshnessGoal value={fresh} bad={badFresh} disabled={disabled} onChange={setFresh} />
            <ColumnList {...{ columns, disabled, patch }} />
            {badEvery ? <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_warehouse.wizard.need_schedule', 'How often is a whole number of minutes from {min} to {max}, or empty to load only when you choose.', { min, max: SCHEDULE_MINUTES.max })}</p> : null}
            {tooMany ? <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_warehouse.wizard.need_fewer_personal', 'Mark at most {n} columns as personal data.', { n: MAX_PERSONAL })}</p> : null}
            <SettingsButtons disabled={disabled || badEvery || badFresh || tooMany} busy={save.isPending} {...{ dirty, reset, onSave }} />
        </section>
    );
}

function SettingsButtons({ dirty, disabled, busy, reset, onSave }: {
    dirty: boolean; disabled: boolean; busy: boolean; reset: () => void; onSave: () => void;
}) {
    const { t } = useTranslation();
    return (
        <div className="studio-source-save">
            {dirty && <Button size="sm" variant="ghost" disabled={busy} onClick={reset}>{t('studio_workspace.discard', 'Discard changes')}</Button>}
            <Button size="sm" variant="primary" disabled={disabled || !dirty} busy={busy} onClick={onSave}>{t('studio_warehouse.settings.save', 'Save changes')}</Button>
        </div>
    );
}

function ColumnList({ columns, disabled, patch }: {
    columns: Column[]; disabled: boolean; patch: (key: string, change: Partial<Column>) => void;
}) {
    const { t } = useTranslation();
    const [query, search] = useState('');
    const shown = columns.filter((c) => c.key.toLowerCase().includes(query.trim().toLowerCase()));
    const title = t('studio_warehouse.wizard.columns', 'Columns');
    const find = t('studio_workspace.column_search', 'Find a column');
    if (!columns.length) return null;
    return (
        <div className="studio-source-columns">
            <h4>{title}<span>{query ? shown.length + ' / ' : ''}{columns.length}</span></h4>
            {columns.length > 5 && <TextField type="search" value={query} aria-label={find} placeholder={find} onChange={(e) => search(e.target.value)} />}
            {!shown.length && <p role="status">{t('studio_workspace.no_column', 'No matching columns.')}</p>}
            <ul aria-label={title}>
                {shown.map((c) => <ColumnSettings key={c.key} column={c} disabled={disabled} onChange={(p) => patch(c.key, p)} />)}
            </ul>
        </div>
    );
}

/** How far behind its source the table may be, in minutes: the field, what it does, and a sentence when it is not a number. */
function FreshnessGoal({ value, bad, disabled, onChange }: { value: string; bad: boolean; disabled: boolean; onChange: (v: string) => void }) {
    const { t } = useTranslation();
    return (
        <>
            <Labeled label={t('studio_warehouse.settings.freshness', 'How far behind may the table be? Minutes (empty: no goal)')}>{(id) => <TextField id={id} value={value} inputMode="numeric" disabled={disabled} aria-invalid={bad || undefined} onChange={(e) => onChange(e.target.value.trim())} />}</Labeled>
            <p className="text-xs text-[var(--text-tertiary)]">{t('studio_warehouse.wizard.freshness_note', 'You get one message when the table falls behind this goal, and one when it is up to date again.')}</p>
            {bad ? <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_warehouse.wizard.need_freshness', 'The goal is a whole number of minutes, or empty for no goal.')}</p> : null}
        </>
    );
}

function ColumnSettings({ column: c, disabled, onChange }: { column: Column; disabled: boolean; onChange: (p: Partial<Column>) => void }) {
    const { t } = useTranslation();
    const date = c.type === 'date' || c.type === 'datetime';
    return (
        <li className="studio-source-column">
            <strong title={c.key}>{c.key}</strong>
            <Select value={c.type} disabled={disabled} aria-label={t('studio_warehouse.wizard.type_of', 'Type of {key}', { key: c.key })} onChange={(e) => onChange({ type: e.target.value, format: undefined })}>
                {WIZARD_FIELD_TYPES.map((ty) => <option key={ty} value={ty}>{typeText(ty, t)}</option>)}
            </Select>
            {date ? (
                <Select value={c.format?.date ?? 'ymd'} disabled={disabled} aria-label={t('studio_warehouse.wizard.date_order_of', 'How {key} writes a date', { key: c.key })} onChange={(e) => onChange({ format: { date: e.target.value as 'dmy' } })}>
                    {['dmy', 'mdy', 'ymd'].map((o) => <option key={o} value={o}>{dateOrderText(o, t)}</option>)}
                </Select>
            ) : null}
            {c.type === 'number' ? (
                <Select value={c.format?.decimal ?? '.'} disabled={disabled} aria-label={t('studio_warehouse.wizard.decimal_of', 'Decimal sign of {key}', { key: c.key })} onChange={(e) => onChange({ format: { decimal: e.target.value as ',' } })}>
                    {[',', '.'].map((o) => <option key={o} value={o}>{decimalText(o, t)}</option>)}
                </Select>
            ) : null}
            <label className="flex items-center gap-1">
                <Checkbox checked={c.marked} disabled={disabled || !!c.found} onChange={() => onChange({ marked: !c.marked })} />
                {t('studio_warehouse.wizard.personal_mark', 'Personal data')}
            </label>
            {c.found ? <span>{t('studio_warehouse.wizard.personal_found', 'Found: {kind}', { kind: personalKindText(c.found, t) })}</span> : null}
        </li>
    );
}
