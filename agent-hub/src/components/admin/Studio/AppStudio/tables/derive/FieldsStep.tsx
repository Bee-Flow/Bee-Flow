import { Loader2, Plus } from 'lucide-react';
import { useState } from 'react';

import useTranslation from '@/hooks/useTranslation';

import FieldEditor from './FieldEditor';
import type { FieldEditorProps } from './FieldEditor';
import ProposalGrid from './ProposalGrid';
import { INPUT, LABEL } from './RuleInputs';
import type { FieldStats } from './fieldStats';
import type { PreviewState, Proposals } from './useSplitWizard';
import { droppedLine } from './wizardModel';
import type { FieldColumn, SampleValue } from './wizardModel';
import type { ModelTable } from '../tablesManagerModel';

/**
 * Step 2: the fields to make, proposal first. The model's proposal arrives when the step opens;
 * the grid shows what every field finds in the sample values; a field's "not found" values can
 * be sent back to improve it; "Add a field" asks what it should find. A column header opens the
 * field's editor in place of the grid.
 */

const SMALL_BTN = 'inline-flex items-center gap-1.5 self-start rounded-md border px-2.5 py-1.5 text-xs border-[var(--border-default)] text-[var(--text-primary)] disabled:opacity-50';
const SHOWN_MISSES = 3;

/** What the field editor does with the draft (a field by its key, a rule by its id). */
export interface FieldActions extends Pick<FieldEditorProps, 'onKind' | 'onRule' | 'onRemoveRule'> {
    onRename: (key: string, name: string) => void;
    onType: (key: string, type: string) => void;
    onRemoveField: (key: string) => void;
    onAddRule: (key: string) => void;
}

export interface FieldsStepProps {
    table: ModelTable;
    from: string;
    goal: string;
    values: SampleValue[];
    columns: FieldColumn[];
    preview: PreviewState;
    stats: Record<string, FieldStats>;
    proposals: Proposals | null;
    isNew: (key: string) => boolean;
    actions: FieldActions;
    /** A field added by hand (no model): answers its key. */
    onAddByHand: (name: string) => string | null;
}

function NotFoundStrip({ column, stats, proposals, goal }: { column: FieldColumn; stats: FieldStats; proposals: Proposals | null; goal: string }) {
    const { t } = useTranslation();
    const { count, values } = stats.notFound;
    const busy = proposals?.improving === column.key;
    return (
        <div className="flex flex-wrap items-center gap-2 rounded-md border px-2 py-1.5 text-xs border-[var(--border-default)]" data-testid="not-found">
            <span className="text-[var(--text-primary)]">{t('studio_derive.not_found', '{field}: not found ({n})', { field: column.name, n: count.toLocaleString() })}</span>
            <span className="min-w-0 flex-1 truncate text-[var(--text-tertiary)]">{values.slice(0, SHOWN_MISSES).join(' · ')}</span>
            {proposals && values.length ? (
                <button type="button" className={SMALL_BTN} disabled={proposals.busy} onClick={() => proposals.improve(column.key, goal)}
                    aria-label={t('studio_derive.improve_field', 'Improve {field}', { field: column.name })}>
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                    {t('studio_derive.improve', 'Improve')}
                </button>
            ) : null}
        </div>
    );
}

/**
 * "Add a field": with the model, it asks what the field should find; a field can always be made by
 * hand too (a name, then its editor), so a proposal that fails or is refused never leaves the step
 * without a way on.
 */
function AddField({ proposals, onAddByHand, onOpen }: { proposals: Proposals | null; onAddByHand: (name: string) => string | null; onOpen: (key: string) => void }) {
    const { t } = useTranslation();
    const [mode, setMode] = useState<'closed' | 'ask' | 'hand'>('closed');
    const [text, setText] = useState('');
    if (mode === 'closed') {
        return (
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={SMALL_BTN} onClick={() => setMode(proposals ? 'ask' : 'hand')}><Plus className="h-3.5 w-3.5" aria-hidden="true" /> {t('studio_derive.add_rule', 'Add a field')}</button>
                {proposals ? (
                    <button type="button" className="px-1 py-1.5 text-xs text-[var(--text-tertiary)] underline" onClick={() => setMode('hand')}>{t('studio_derive.add_by_hand', 'Add one by hand')}</button>
                ) : null}
            </div>
        );
    }
    const asking = mode === 'ask' && !!proposals;
    const done = () => {
        if (asking) proposals.propose(text);
        else { const key = onAddByHand(text); if (key) onOpen(key); }
        setText('');
        setMode('closed');
    };
    return (
        <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={LABEL}>{asking ? t('studio_derive.what_find', 'What should it find?') : t('studio_derive.field_name_new', 'Name of the new field')}</span>
                <input className={INPUT} value={text} onChange={(e) => setText(e.target.value)} placeholder={asking ? t('studio_derive.what_find_example', 'for example: the frame size') : undefined} />
            </label>
            <button type="button" className={SMALL_BTN} disabled={!text.trim() || (asking && proposals.busy)} onClick={done}>
                {asking ? t('studio_derive.find_it', 'Find it') : t('studio_derive.add_field', 'Add field')}
            </button>
            <button type="button" className="px-1 py-1.5 text-xs text-[var(--text-tertiary)]" onClick={() => setMode('closed')}>{t('common.cancel', 'Cancel')}</button>
        </div>
    );
}

function ProposalStatus({ proposals, table }: { proposals: Proposals | null; table: ModelTable }) {
    const { t } = useTranslation();
    if (!proposals) return null;
    return (
        <>
            {proposals.busy && !proposals.improving ? (
                <p className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]" role="status"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t('studio_derive.proposing', 'Looking for fields in the values…')}</p>
            ) : null}
            {proposals.error ? <p role="alert" className="text-xs text-[var(--error)]">{proposals.error}</p> : null}
            {proposals.dropped.length ? (
                <details className="text-[11px] text-[var(--text-tertiary)]">
                    <summary>{t('studio_derive.dropped', '{n} proposed rules could not be used', { n: proposals.dropped.length })}</summary>
                    <ul className="list-disc pl-4">{proposals.dropped.map((d, i) => <li key={i}>{droppedLine(d, table, proposals.droppedFields, t)}</li>)}</ul>
                </details>
            ) : null}
        </>
    );
}

export default function FieldsStep(props: FieldsStepProps) {
    const { t } = useTranslation();
    const { table, from, goal, values, columns, preview, stats, proposals, isNew, actions } = props;
    const [editing, setEditing] = useState<string | null>(null);
    const open = columns.find((c) => c.key === editing);
    if (open) {
        const k = open.key;
        return (
            <FieldEditor table={table} column={open} isNew={isNew(k)} values={values} from={from} preview={preview} stats={stats[k]}
                onBack={() => setEditing(null)} onRename={(name) => actions.onRename(k, name)} onType={(type) => actions.onType(k, type)}
                onKind={actions.onKind} onRule={actions.onRule} onRemoveRule={actions.onRemoveRule} onAddRule={() => actions.onAddRule(k)}
                onRemoveField={() => { actions.onRemoveField(k); setEditing(null); }}
                onAsk={proposals ? (g) => proposals.improve(k, g || goal) : null} asking={proposals?.improving === k} />
        );
    }
    const fromName = (table.fields || []).find((f) => f.key === from)?.name || from;
    return (
        <div className="flex flex-col gap-3">
            <ProposalStatus proposals={proposals} table={table} />
            {preview.unavailable ? <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_derive.preview_after_save', 'The preview shows once this table is saved.')}</p> : null}
            {columns.length ? (
                <ProposalGrid from={from} fromName={fromName} values={values} columns={columns} result={preview.result} stats={stats} onOpen={setEditing} />
            ) : (proposals?.busy ? null : <p className="text-xs text-[var(--text-tertiary)]">{t('studio_derive.no_fields_yet', 'No fields yet. Add a field, and say what it should find.')}</p>)}
            {columns.filter((c) => (stats[c.key]?.notFound.count ?? 0) > 0).map((c) => <NotFoundStrip key={c.key} column={c} stats={stats[c.key]} proposals={proposals} goal={goal} />)}
            <AddField proposals={proposals} onAddByHand={props.onAddByHand} onOpen={setEditing} />
        </div>
    );
}
