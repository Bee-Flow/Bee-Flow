/**
 * Changing a saved source by hand, in its panel's Settings tab: its name, how often it loads (not
 * for an uploaded file, which never changes), and per column its type, how it writes dates and
 * numbers, and whether it is personal data. One save; the server checks it as the builder's tool
 * does. Only what the owner changed is sent, laid over the source as it is at the moment of saving,
 * so a change the builder made meanwhile to another column stays. A column whose name says it holds
 * personal data is shown as found and cannot be unmarked, as in the wizard. A changed type changes
 * the column in the table; the saved message says how many values could not be read as the new type.
 */
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { Checkbox, Select, TextField } from '@/ui/fields';
import type { SettingsSaved, SourceSettings, SourceView, ValueFormat, WarehouseApi } from '@/api/studioWarehouse';
import Labeled from './Labeled';
import { dateOrderText, decimalText, personalKindText, refusalText, typeText } from './sourcesModel';
import { MAX_PERSONAL, SCHEDULE_MINUTES, WIZARD_FIELD_TYPES } from './sourceWizardModel';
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

/** What the form sends: only what the owner changed since the form opened (`start`), over the source as it is now. */
function settingsOf(source: SourceView, start: { name: string; every: string; columns: readonly Column[] }, now: { name: string; every: string; columns: readonly Column[] }, current: Current): SourceSettings {
    const minutes = now.every.trim() === '' ? null : Number(now.every);
    const fields = now.columns.filter((c, i) => c.type !== start.columns[i]?.type).map((c) => ({ key: c.key, type: c.type }));
    const formats = formatsOf(start.columns, now.columns, current);
    const subjectFields = subjectFieldsOf(start.columns, now.columns, current);
    return {
        ...(now.name.trim() && now.name.trim() !== start.name ? { name: now.name.trim() } : {}),
        ...(source.kind !== 'file' && now.every.trim() !== start.every.trim() ? { everyMinutes: minutes } : {}),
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

export default function SourceSettingsForm({ api, appId, source, fields, subjectFields, personalByName = {}, disabled }: SourceSettingsFormProps) {
    const { t } = useTranslation();
    const [start] = useState(() => ({
        name: source.name, every: source.everyMinutes ? String(source.everyMinutes) : '',
        columns: fields.map((f): Column => ({ ...f, format: source.formats?.[f.key], marked: subjectFields.includes(f.key) || !!personalByName[f.key], ...(personalByName[f.key] ? { found: personalByName[f.key] } : {}) })),
    }));
    const [name, setName] = useState(start.name);
    const [every, setEvery] = useState(start.every);
    const [columns, setColumns] = useState<Column[]>(start.columns);
    const save = useWarehouseChange(appId, (s: SourceSettings) => api.settings(appId, source.id, s));
    const minutes = Number(every);
    const badEvery = source.kind !== 'file' && every.trim() !== '' && !(Number.isInteger(minutes) && minutes >= SCHEDULE_MINUTES.min && minutes <= SCHEDULE_MINUTES.max);
    const current: Current = { formats: source.formats ?? {}, subjectFields };
    const tooMany = (subjectFieldsOf(start.columns, columns, current)?.length ?? 0) > MAX_PERSONAL;
    const patch = (key: string, p: Partial<Column>) => setColumns((cs) => cs.map((c) => (c.key === key ? { ...c, ...p } : c)));
    const onSave = () => save.mutate(settingsOf(source, start, { name, every, columns }, current), {
        onSuccess: (out) => toast.success(savedText(out, t)),
        onError: (e) => toast.error(refusalText(e, t)),
    });
    return (
        <section className="flex flex-col gap-2" aria-label={t('studio_warehouse.settings.title', 'Change the source')}>
            <h3 className="text-xs font-medium text-[var(--text-primary)]">{t('studio_warehouse.settings.title', 'Change the source')}</h3>
            <Labeled label={t('studio_warehouse.wizard.name', 'Name')}>{(id) => <TextField id={id} value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} />}</Labeled>
            {source.kind === 'file' ? null : (
                <Labeled label={t('studio_warehouse.wizard.schedule', 'Load every … minutes (empty: only when you choose)')}>{(id) => <TextField id={id} value={every} inputMode="numeric" disabled={disabled} aria-invalid={badEvery || undefined} onChange={(e) => setEvery(e.target.value.trim())} />}</Labeled>
            )}
            <ul className="flex flex-col gap-1" aria-label={t('studio_warehouse.wizard.columns', 'Columns')}>
                {columns.map((c) => <ColumnSettings key={c.key} column={c} disabled={disabled} onChange={(p) => patch(c.key, p)} />)}
            </ul>
            {badEvery ? <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_warehouse.wizard.need_schedule', 'How often is a whole number of minutes from {min} to {max}, or empty to load only when you choose.', { min: SCHEDULE_MINUTES.min, max: SCHEDULE_MINUTES.max })}</p> : null}
            {tooMany ? <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_warehouse.wizard.need_fewer_personal', 'Mark at most {n} columns as personal data.', { n: MAX_PERSONAL })}</p> : null}
            <span><Button size="sm" disabled={disabled || badEvery || tooMany} busy={save.isPending} onClick={onSave}>{t('studio_warehouse.settings.save', 'Save changes')}</Button></span>
        </section>
    );
}

function ColumnSettings({ column: c, disabled, onChange }: { column: Column; disabled: boolean; onChange: (p: Partial<Column>) => void }) {
    const { t } = useTranslation();
    const date = c.type === 'date' || c.type === 'datetime';
    return (
        <li className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span className="min-w-[6rem] flex-1 truncate">{c.key}</span>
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
