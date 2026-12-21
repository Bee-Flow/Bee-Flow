import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightLeft, Info, Minus, Pencil, Plus, X } from 'lucide-react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import type { FieldChange, FieldDiff, VersionRow } from '@/api/queries/automation/versions';
import HistoryCanvas, { hasCanvas, HistoryViewSwitch } from '../history/HistoryCanvas';
import type { Annotation } from '../flow/HistoryAnnotations';
import FieldDiffTable from './FieldDiffTable';
import { emptyDiffText } from './versionText';
import VersionMiniCanvas from './VersionMiniCanvas';

interface Read<T> {
    data?: T;
    isError: boolean;
    isLoading: boolean;
    refetch: () => Promise<unknown>;
}

interface Props {
    selected: VersionRow;
    compare: VersionRow | null;
    diff: Read<FieldDiff>;
    definition: Read<Record<string, unknown>>;
}

type Change = FieldChange['change'];
type Filter = { kind: Change } | { stepId: string } | null;
const KINDS: Change[] = ['added', 'changed', 'removed', 'moved'];
const ICONS = { added: Plus, changed: Pencil, removed: Minus, moved: ArrowRightLeft };
const COLORS = {
    added: 'text-[var(--success-ink)]', removed: 'text-[var(--error-ink)]',
    changed: 'text-[var(--warning-ink)]', moved: 'text-[var(--text-secondary)]',
};

function changeNames(t: TranslateFn) {
    return {
        added: t('automation_canvas.version_added', 'Added'),
        changed: t('automation_canvas.version_changed', 'Changed'),
        removed: t('automation_canvas.version_removed', 'Removed'),
        moved: t('automation_canvas.version_moved', 'Moved'),
    };
}

function annotations(changes: FieldChange[], t: TranslateFn) {
    const names = changeNames(t);
    const marks = new Map<string, Annotation>();
    // A removed step exists only on the other side of the comparison. A
    // change of settings carries more information than a move on its own.
    for (const kind of ['moved', 'changed', 'added'] as const) {
        for (const row of changes) {
            if (row.change === kind) marks.set(row.stepId, { kind, label: names[kind] });
        }
    }
    return marks;
}

function ChangeTypes({ changes, filter, onSelect }: { changes: FieldChange[]; filter: Filter; onSelect: (next: Filter) => void }) {
    const { t } = useTranslation();
    const names = changeNames(t);
    const byKind = filter && 'kind' in filter ? filter.kind : null;
    return (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('automation_canvas.version_filter', 'Filter changes')}>
            {KINDS.map(kind => {
                const count = changes.filter(c => c.change === kind).length;
                if (!count) return null;
                const Icon = ICONS[kind];
                return (
                    <button key={kind} type="button" aria-pressed={kind === byKind} onClick={() => onSelect(kind === byKind ? null : { kind })}
                        className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg border hover:bg-[var(--bg-secondary)] ${kind === byKind
                            ? 'bg-[var(--bg-secondary)] border-[var(--accent-primary)]' : 'border-[var(--border-default)]'}`}>
                        <Icon size={13} aria-hidden="true" className={COLORS[kind]} />
                        {names[kind]} <span className="tabular-nums text-[var(--text-secondary)]">{count}</span>
                    </button>
                );
            })}
        </div>
    );
}

function Retry({ message, onClick }: { message: string; onClick: () => void }) {
    const { t } = useTranslation();
    return (
        <div role="alert" className="text-[var(--error-ink)] flex items-center gap-2">
            {message}
            <button type="button" className="font-semibold underline underline-offset-2" onClick={onClick}>
                {t('automation_canvas.retry_open', 'Try again')}
            </button>
        </div>
    );
}

function ChangeDetails({ filter, list, children }: { filter: Filter; list: boolean; children: React.ReactNode }) {
    const details = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (filter && !list) details.current?.scrollIntoView?.({ block: 'nearest' });
    }, [filter, list]);
    return <div ref={details} className="scroll-my-3 min-w-0">{children}</div>;
}

function FilterSummary({ count, total, list, onClear }: { count: number; total: number; list: boolean; onClear: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center justify-between text-[var(--text-secondary)]" role="status">
            <span>{count
                ? t('automation_canvas.version_showing', 'Showing {shown} of {total} changes', { shown: count, total })
                : t('automation_history.unchanged', 'This step has no changes.')}</span>
            <button type="button" onClick={onClear} className="inline-flex items-center gap-1 text-[var(--text-primary)] font-medium hover:underline">
                <X size={14} />{list ? t('automation_canvas.version_clear', 'Show all changes') : t('automation_history.close_changes', 'Close details')}
            </button>
        </div>
    );
}

function ChangesBody({ selected, compare, diff, filter, onSelect, list }: Omit<Props, 'definition'> & {
    filter: Filter; onSelect: (next: Filter) => void; list: boolean;
}) {
    const { t } = useTranslation();
    const changes = diff.data?.changes ?? [];
    if (!compare) {
        return <p className="text-[var(--text-secondary)]">{t('automations.versions.firstVersion', 'This is the first version; there is nothing to compare with yet.')}</p>;
    }
    if (diff.isError) return <Retry message={t('automations.versions.diffFailed', 'The changes could not be loaded.')} onClick={() => diff.refetch()} />;
    if (diff.isLoading) return <div role="status" className="text-[var(--text-tertiary)]">{t('common.loading', 'Loading…')}</div>;
    if (!changes.length) {
        return <p className="text-[var(--text-secondary)]">{emptyDiffText(t, diff.data?.layoutOnly)}</p>;
    }
    const rows = filter ? changes.filter(change => 'kind' in filter ? change.change === filter.kind : change.stepId === filter.stepId) : changes;
    return (
        <>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-sm text-[var(--text-primary)]">
                    {compare.isLive && selected.version > compare.version
                        ? t('automations.versions.changesSinceLive', '{count} changes since the live version', { count: changes.length })
                        : t('automations.versions.changesSince', '{count} changes compared with v{version}', { count: changes.length, version: compare.version })}
                </h3>
                <ChangeTypes {...{ changes, filter, onSelect }} />
            </div>
            {filter && <FilterSummary count={rows.length} total={changes.length} list={list} onClear={() => onSelect(null)} />}
            {(list || filter) && rows.length > 0 && (
                <ChangeDetails filter={filter} list={list}>
                    <FieldDiffTable changes={rows} from={compare.version} to={selected.version} />
                </ChangeDetails>
            )}
        </>
    );
}

function VersionGraph({ definition, diff, filter, onSelect, list, selected }: Omit<Props, 'compare'> & {
    filter: Filter; onSelect: (filter: Filter) => void; list: boolean;
}) {
    const { t } = useTranslation();
    const changes = diff.isError ? null : diff.data;
    const marks = useMemo(() => annotations(changes?.changes ?? [], t), [changes, t]);
    if (definition.isError) return <Retry message={t('automations.versions.loadFailed', 'This version could not be loaded.')} onClick={() => definition.refetch()} />;
    if (definition.isLoading) return <p role="status">{t('common.loading', 'Loading…')}</p>;
    const step = filter && 'stepId' in filter ? filter.stepId : undefined;
    const pick = (id: string) => onSelect(step === id ? null : { stepId: id });
    if (list || !hasCanvas(definition.data)) {
        return <VersionMiniCanvas definition={definition.data} selected={step}
            added={changes?.stepIds.added ?? []} changed={changes?.stepIds.changed ?? []} onFilter={pick} />;
    }
    return (
        <div className="h-[clamp(340px,49vh,720px)] rounded-xl border border-[var(--border-default)] overflow-hidden">
            <HistoryCanvas definition={definition.data} selection={step} onSelect={marks.size ? pick : undefined} marks={marks}
                label={t('automation_history.version_canvas', 'Canvas for version {version}', { version: selected.version })} />
        </div>
    );
}

export default function VersionChanges({ definition, diff, selected, compare }: Props) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<Filter>(null);
    const [showList, setShowList] = useState(false);
    const available = !definition.isError && hasCanvas(definition.data);
    const list = showList || !available;
    return (
        <div className="flex flex-col gap-3">
            {available && (
                <div className="flex flex-wrap gap-2 items-center justify-between">
                    <HistoryViewSwitch list={list} label={t('automation_history.changes', 'Changes')}
                        onChange={next => { setShowList(next); setFilter(null); }} />
                    {!list && !diff.isError && !!diff.data?.changes.length && (
                        <p className="text-xs text-[var(--text-secondary)]">
                            {t('automation_history.inspect', 'Select a step or a change below to see the details.')}
                        </p>
                    )}
                </div>
            )}
            <VersionGraph {...{ definition, selected, diff, filter, list }} onSelect={setFilter} />
            <ChangesBody {...{ selected, compare, diff, filter, list }} onSelect={setFilter} />
            <div className="flex items-center gap-2 text-xs text-[var(--text-tertiary)]">
                <Info size={14} className="shrink-0" />
                {t('automations.versions.layoutNote', "Layout and position changes don't count as a version; they are merged into the next real change.")}
            </div>
        </div>
    );
}
