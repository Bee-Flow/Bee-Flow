/**
 * The links of a model table to other model tables: the ones it has (each removable), and a new one in three
 * choices (a column here, a table and its column there). Check counts how many rows find a row on the other side
 * before anything is saved, shows up to ten values without a match (never when a column holds personal data),
 * and offers a tidy-up as a proposal when trimming spaces and ignoring case would match more rows: applying it
 * adds a derived column to the recipe, linking that column stays the person's choice. Save link stores it.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { linksApi } from '@/api/studioWarehouseLinks';
import type { LinkCheck, LinkedField, LinkInput, LinksApi, TidyStep } from '@/api/studioWarehouseLinks';
import type { ModelTablesApi, ModelTablesView, ModelTableView } from '@/api/studioWarehouseModels';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import BridgeToggle from './BridgeToggle';
import { useModelChange } from './modelTableQueries';
import { stepsOf } from './modelTablesModel';
import { refusalReason } from '../sourcesModel';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';
const TEXT = 'text-sm text-[var(--text-secondary)]';

export interface LinkPanelProps {
    api: ModelTablesApi;
    appId: string;
    view: ModelTablesView;
    table: ModelTableView;
    disabled?: boolean;
    /** Injectable for tests. */
    links?: LinksApi;
}

const fieldsOf = (t: ModelTableView): LinkedField[] => t.fields as LinkedField[];
const nameOf = (t: ModelTableView | undefined, key: string): string => (t ? fieldsOf(t).find((f) => f.key === key)?.name || key : key);

/** The check: a read that changes nothing, asked again for every choice. */
function useLinkCheck(links: LinksApi, appId: string, tableId: string) {
    const { client } = useOptionalQueryClient();
    return useMutation({ mutationFn: (input: LinkInput) => links.check(appId, tableId, input) }, client);
}

export default function LinkPanel({ api, appId, view, table, disabled = false, links = linksApi }: LinkPanelProps) {
    const { t } = useTranslation();
    const [field, setField] = useState('');
    const [toTable, setToTable] = useState('');
    const [toField, setToField] = useState('');
    const check = useLinkCheck(links, appId, table.id);
    const others = view.tables.filter((x) => x.id !== table.id);
    const target = others.find((x) => x.id === toTable);
    const linked = fieldsOf(table).filter((f) => f.link);
    const input = field && toTable && toField ? { field, toTable, toField } : null;
    const choose = (set: (v: string) => void) => (v: string) => { set(v); check.reset(); };
    const remove = useModelChange(appId, (key: string) => links.remove(appId, table.id, key));
    const save = useModelChange(appId, (i: LinkInput) => links.save(appId, table.id, i));
    const onSave = (i: LinkInput) => save.mutate(i, {
        onSuccess: () => { toast.success(t('studio_links.saved', 'The link is saved.')); setField(''); setToTable(''); setToField(''); check.reset(); },
        onError: (e) => toast.error(`${t('studio_links.save_failed', 'The link could not be saved.')} ${refusalReason(e, t)}`),
    });
    return (
        <section className="flex flex-col gap-3" data-testid="link-panel" aria-label={t('studio_links.tab', 'Links')}>
            <p className={MUTED}>{t('studio_links.intro', 'A link matches a column of this table with a column of another model table, so a measure here can be split by what the other table knows. Nothing is merged: rows without a match are counted under Unknown.')}</p>
            <ExistingLinks view={view} linked={linked} disabled={disabled} busy={remove.isPending} onRemove={(key) => remove.mutate(key, { onError: (e) => toast.error(`${t('studio_links.remove_failed', 'The link could not be removed.')} ${refusalReason(e, t)}`) })} t={t} />
            <BridgeToggle appId={appId} view={view} table={table} disabled={disabled} />
            <h3 className="text-xs font-medium text-[var(--text-primary)]">{t('studio_links.new', 'New link')}</h3>
            {others.length ? (
                <div className="flex flex-wrap items-center gap-2">
                    <Select aria-label={t('studio_links.field', 'Column here')} value={field} disabled={disabled} onChange={(e) => choose(setField)(e.target.value)}>
                        <option value="">{t('studio_links.pick_field', 'Column here…')}</option>
                        {fieldsOf(table).filter((f) => !f.link).map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
                    </Select>
                    <Select aria-label={t('studio_links.to_table', 'Other table')} value={toTable} disabled={disabled} onChange={(e) => { choose(setToTable)(e.target.value); setToField(''); }}>
                        <option value="">{t('studio_links.pick_table', 'Other table…')}</option>
                        {others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </Select>
                    <Select aria-label={t('studio_links.to_field', 'Column there')} value={toField} disabled={disabled || !target} onChange={(e) => choose(setToField)(e.target.value)}>
                        <option value="">{t('studio_links.pick_field_there', 'Column there…')}</option>
                        {target ? fieldsOf(target).filter((f) => !f.link).map((f) => <option key={f.key} value={f.key}>{f.name}</option>) : null}
                    </Select>
                    <Button size="sm" disabled={disabled || !input || check.isPending} busy={check.isPending} onClick={() => input && check.mutate(input)}>{t('studio_links.check', 'Check')}</Button>
                </div>
            ) : <p className={MUTED}>{t('studio_links.no_other', 'There is no other model table to link to yet.')}</p>}
            {check.isError ? <p className={MUTED} role="alert">{t('studio_links.check_failed', 'The link could not be checked.')}</p> : null}
            {check.data && input && target ? (
                <CheckResult result={check.data} api={api} appId={appId} view={view} target={target} input={input} disabled={disabled} t={t}
                    saving={save.isPending} onSave={() => onSave(input)} />
            ) : null}
        </section>
    );
}

interface ExistingProps { view: ModelTablesView; linked: LinkedField[]; disabled: boolean; busy: boolean; onRemove: (key: string) => void; t: T }

/** The links the table has: where each points, with a button to remove it. */
function ExistingLinks({ view, linked, disabled, busy, onRemove, t }: ExistingProps) {
    if (!linked.length) return <p className={MUTED}>{t('studio_links.none', 'This table links to no other table yet.')}</p>;
    return (
        <ul className="flex flex-col gap-1">
            {linked.map((f) => {
                const to = view.tables.find((x) => x.id === f.link?.table);
                return (
                    <li key={f.key} className="flex flex-wrap items-center gap-2 border-t pt-1 border-[var(--border-default)]" data-link-field={f.key}>
                        <span className="text-sm text-[var(--text-primary)]">{t('studio_links.line', '{field} → {table}, {toField}', { field: f.name, table: to?.name ?? f.link?.table ?? '', toField: nameOf(to, f.link?.on ?? '') })}</span>
                        <Button size="sm" variant="ghost" disabled={disabled || busy} onClick={() => onRemove(f.key)}>{t('studio_links.remove', 'Remove')}</Button>
                    </li>
                );
            })}
        </ul>
    );
}

interface ResultProps {
    result: LinkCheck; api: ModelTablesApi; appId: string; view: ModelTablesView; target: ModelTableView;
    input: LinkInput; disabled: boolean; saving: boolean; onSave: () => void; t: T;
}

function CheckResult({ result, api, appId, view, target, input, disabled, saving, onSave, t }: ResultProps) {
    const there = { table: target.name, field: nameOf(target, input.toField) };
    return (
        <div className="flex flex-col gap-2 border-t pt-2 border-[var(--border-default)]" data-testid="link-check">
            <p className="text-sm text-[var(--text-primary)]">{t('studio_links.matched', '{matched} of {rows} rows find a row in {table}.', { matched: result.matched.toLocaleString(), rows: result.rows.toLocaleString(), table: there.table })}</p>
            {result.unmatched > 0 ? <p className={TEXT}>{unmatchedText(result, there.table, t)}</p> : null}
            <p className={TEXT}>{result.oneToOne
                ? t('studio_links.one_to_one', 'Every value occurs once here: one row here, one row there.')
                : t('studio_links.many_to_one', 'Several rows here can share one row of {table}.', { table: there.table })}</p>
            {result.duplicateKeys > 0 ? (
                <p className={TEXT}>{t('studio_links.duplicates', '{n} values occur more than once in {field} of {table}: the link reads one of those rows.', { n: result.duplicateKeys.toLocaleString(), field: there.field, table: there.table })}</p>
            ) : null}
            {result.tidy ? <TidyProposal tidy={result.tidy} api={api} appId={appId} view={view} disabled={disabled} t={t} /> : null}
            <Sample result={result} t={t} />
            <div><Button variant="primary" size="sm" disabled={disabled || saving} busy={saving} onClick={onSave}>{t('studio_links.save', 'Save link')}</Button></div>
        </div>
    );
}

/** The rows without a match, in one sentence that counts one row as one. */
export function unmatchedText(r: Pick<LinkCheck, 'unmatched' | 'empty'>, table: string, t: T): string {
    const vars = { n: r.unmatched.toLocaleString(), empty: r.empty.toLocaleString(), table };
    if (r.unmatched === 1) return r.empty === 1
        ? t('studio_links.unmatched_one_empty', '1 row finds none, and it is empty: a split by a column of {table} counts it under Unknown.', vars)
        : t('studio_links.unmatched_one', '1 row finds none: a split by a column of {table} counts it under Unknown.', vars);
    if (r.empty === 0) return t('studio_links.unmatched', '{n} rows find none: a split by a column of {table} counts them under Unknown.', vars);
    if (r.empty === 1) return t('studio_links.unmatched_empty_one', '{n} rows find none (1 of them is empty): a split by a column of {table} counts them under Unknown.', vars);
    return t('studio_links.unmatched_empty', '{n} rows find none ({empty} of them are empty): a split by a column of {table} counts them under Unknown.', vars);
}

function Sample({ result, t }: { result: LinkCheck; t: T }) {
    if (result.personal) return <p className={MUTED}>{t('studio_links.personal', 'The values without a match are not shown: one of the columns holds personal data. Only the counts are.')}</p>;
    if (!result.sample?.length) return null;
    return (
        <div className="flex flex-col gap-1">
            <span className={MUTED}>{t('studio_links.sample', 'Values without a match, most frequent first')}</span>
            <ul className="flex flex-col gap-0.5" data-testid="link-sample">
                {result.sample.map((s) => (
                    <li key={s.value} className="flex items-baseline gap-2 text-xs">
                        <code className="text-[var(--text-primary)]">{s.value}</code>
                        <span className={MUTED}>{s.rows === 1 ? t('studio_links.sample_rows_one', '1 row') : t('studio_links.sample_rows', '{n} rows', { n: s.rows.toLocaleString() })}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

interface TidyProps { tidy: NonNullable<LinkCheck['tidy']>; api: ModelTablesApi; appId: string; view: ModelTablesView; disabled: boolean; t: T }

/** The tidy-up as a proposal: one derived column per model table whose values change, added only when asked. */
function TidyProposal({ tidy, api, appId, view, disabled, t }: TidyProps) {
    const [dismissed, setDismissed] = useState(false);
    const apply = useModelChange(appId, async (steps: TidyStep[]) => {
        for (const s of steps) {
            const owner = view.tables.find((x) => x.id === s.tableId);
            if (owner) await api.setRecipe(appId, s.tableId, [...stepsOf(owner), s.step]);
        }
    });
    if (dismissed) return null;
    const tableName = (id: string) => view.tables.find((x) => x.id === id)?.name ?? id;
    return (
        <div className="flex flex-col gap-1 rounded border p-2 border-[var(--border-default)]" data-testid="link-tidy">
            <p className="text-sm text-[var(--text-primary)]">{t('studio_links.tidy', 'Without spaces around the values and with upper and lower case alike, {n} rows would find a row.', { n: tidy.matched.toLocaleString() })}</p>
            {tidy.steps.map((s) => (
                <span key={`${s.tableId}:${s.column}`} className={TEXT}>{t('studio_links.tidy_step', 'Add the column {column} to {table}.', { column: s.column, table: tableName(s.tableId) })}</span>
            ))}
            {tidy.otherSide ? <span className={MUTED}>{t('studio_links.tidy_other', 'The other column is no text column of a model table: tidy it where it is made.')}</span> : null}
            {tidy.steps.length ? (
                <span className="flex gap-2">
                    <Button size="sm" disabled={disabled || apply.isPending} busy={apply.isPending}
                        onClick={() => apply.mutate(tidy.steps, {
                            onSuccess: () => { toast.success(t('studio_links.tidy_done', 'The tidy column is added. Link it once the table has refreshed.')); setDismissed(true); },
                            onError: (e) => toast.error(`${t('studio_links.tidy_failed', 'The tidy column could not be added.')} ${refusalReason(e, t)}`),
                        })}>{t('studio_links.tidy_apply', 'Add the tidy column')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setDismissed(true)}>{t('studio_links.tidy_dismiss', 'Not now')}</Button>
                </span>
            ) : null}
        </div>
    );
}
