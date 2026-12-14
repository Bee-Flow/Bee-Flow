/**
 * The column panel of the query editor: a person types the result they want for a few rows and the
 * server finds a formula that gives them, by code, and counts it over the whole step; or they describe
 * the column in words, which the one AI button of the rows (Edit) drafts in the chat together with the
 * rows they typed, personal columns left out. Nothing is sent to the assistant from here and nothing
 * is saved: "Use this column" adds the step to the list, and the person saves the steps.
 */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { FIELD, TextField } from '@/ui/fields';
import type { ModelTablesApi, RecipeStep } from '@/api/studioWarehouseModels';
import { columnNameOf } from '../models/modelTablesModel';
import { useColumnSuggest } from '../models/modelTableQueries';
import { refusalText } from '../sourcesModel';
import Labeled from '../Labeled';
import { SHOWN_COLUMNS, exampleRows, personalAmong, typedExamples, worthShowing } from './columnProposalModel';
import ProposalCard from './ProposalCard';
import type { ColumnProfile } from './ProfileHeader';
import type { ColumnPanel } from './useColumnPanel';

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const CELL = 'max-w-[10rem] truncate px-2 py-1 text-left align-top';

export interface ColumnProposalProps {
    api: ModelTablesApi;
    appId: string;
    tableId: string;
    steps: RecipeStep[];
    /** The step the new column goes after: the one whose rows are shown. */
    selected: number;
    rows: ReadonlyArray<Record<string, unknown>>;
    heads: ColumnProfile[];
    panel: ColumnPanel;
    /** The assistant in the query editor is on: the box to describe the column in words shows. */
    queryAi: boolean;
    format: (n: number) => string;
    onUse: (step: RecipeStep, after: number) => void;
    disabled?: boolean;
}

const cellText = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function ExampleTable({ shown, rows, panel, disabled }: { shown: ColumnProfile[]; rows: ReadonlyArray<Record<string, unknown>>; panel: ColumnPanel; disabled?: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="overflow-x-auto rounded-lg border border-[var(--border-default)]">
            <table className="w-full text-xs text-[var(--text-secondary)]">
                <caption className="px-2 py-1 text-left text-[var(--text-tertiary)]">{t('studio_query.example.rows', 'Rows of the step')}</caption>
                <thead>
                    <tr className="border-b border-[var(--border-default)]">
                        <th scope="col" className="px-2 py-1 text-left font-medium text-[var(--text-primary)]">{t('studio_query.example.wanted', 'The result you want')}</th>
                        {shown.map((c) => <th key={c.key} scope="col" className="px-2 py-1 text-left font-medium text-[var(--text-primary)]">{c.key}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r, i) => (
                        <tr key={i} className="border-t border-[var(--border-default)]">
                            <td className="px-2 py-1">
                                <TextField className="min-w-[8rem]" aria-label={`${t('studio_query.example.wanted', 'The result you want')} ${i + 1}`} value={panel.wanted[i] ?? ''} disabled={disabled} onChange={(e) => panel.setWanted(i, e.target.value)} />
                            </td>
                            {shown.map((c) => <td key={c.key} className={CELL}>{cellText(r[c.key])}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function Words({ panel, personalShown, disabled }: { panel: ColumnPanel; personalShown: string[]; disabled?: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-1" data-testid="column-words">
            <Labeled label={t('studio_query.words.title', 'Or describe it in words')}>
                {(id) => <textarea id={id} rows={2} className={FIELD} disabled={disabled} value={panel.description} placeholder={t('studio_query.words.placeholder', 'For example: the last name from the full name')} onChange={(e) => panel.setDescription(e.target.value)} />}
            </Labeled>
            <p className={MUTED}>{t('studio_query.words.hint', 'Press Edit: the request, with the rows you typed, goes to the chat and you send it yourself.')}</p>
            {personalShown.length ? <p className={MUTED}>{t('studio_query.words.personal', 'These columns hold personal data and are left out of the request: {names}.', { names: personalShown.join(', ') })}</p> : null}
        </div>
    );
}

export default function ColumnProposal({ api, appId, tableId, steps, selected, rows, heads, panel, queryAi, format, onUse, disabled }: ColumnProposalProps) {
    const { t } = useTranslation();
    const suggest = useColumnSuggest(api, appId);
    const given = exampleRows(rows);
    const shown = heads.slice(0, SHOWN_COLUMNS);
    const personal = new Set(heads.filter((h) => h.personal).map((h) => h.key));
    const examples = typedExamples(given, panel.wanted, shown.map((c) => c.key));
    const find = () => suggest.mutate({ tableId, steps, upTo: selected, ...(columnNameOf(panel.name) ? { name: columnNameOf(panel.name) } : {}), examples });
    const found = suggest.data;
    return (
        <section aria-label={t('studio_query.example.title', 'A column from the results you give')} className="flex flex-col gap-2 rounded-lg border p-3 border-[var(--border-default)]" data-testid="column-panel">
            <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_query.example.title', 'A column from the results you give')}</h3>
            <p className={MUTED}>{t('studio_query.example.intro', 'Type the result you want for a few rows. Bee Flow looks for a formula that gives them and checks it on every row. Nothing is sent to the assistant.')}</p>
            <Labeled label={t('studio_query.example.name', 'Name of the new column')}>
                {(id) => <TextField id={id} value={panel.name} disabled={disabled} onChange={(e) => panel.setName(e.target.value)} />}
            </Labeled>
            <ExampleTable shown={shown} rows={given} panel={panel} disabled={disabled} />
            <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" busy={suggest.isPending} disabled={disabled || !examples.length} onClick={find}>{t('studio_query.example.find', 'Find a formula')}</Button>
                {!examples.length ? <span className={MUTED}>{t('studio_query.example.need_one', 'Type the result for at least one row.')}</span> : null}
                <Button size="sm" variant="ghost" onClick={panel.hide}>{t('studio_query.example.close', 'Close')}</Button>
            </div>
            {suggest.error ? <p className="text-xs text-[var(--text-secondary)]" role="alert">{refusalText(suggest.error, t)}</p> : null}
            {found && !found.suggestions.length ? <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_query.example.none', 'No formula gives what you typed. Give a few more rows, or check what you typed.')}</p> : null}
            {found?.suggestions.length ? (
                <ul className="flex flex-col gap-1" data-testid="column-suggestions">
                    {worthShowing(found.suggestions).map((s) => (
                        <ProposalCard key={s.expr} format={format} disabled={disabled} onUse={() => onUse(s.step, selected)}
                            proposal={{ name: s.name, expr: s.expr, step: s.step, rows: s.rows, filled: s.filled, capped: s.capped, matched: { matched: s.matched, of: s.of }, ...(s.examples ? { confirmed: { n: s.examples.confirmed, of: s.examples.of } } : {}), personal: s.personal }} />
                    ))}
                </ul>
            ) : null}
            {found?.cut ? <p className={MUTED}>{t('studio_query.example.cut', 'The search stopped early. More rows may help.')}</p> : null}
            {queryAi ? <Words panel={panel} personalShown={personalAmong(shown.map((c) => c.key), personal)} disabled={disabled} /> : null}
        </section>
    );
}
