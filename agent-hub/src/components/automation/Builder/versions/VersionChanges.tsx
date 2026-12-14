import { useState } from 'react';
import { ArrowRightLeft, Info, Minus, Pencil, Plus, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { FieldChange, FieldDiff, VersionRow } from '@/api/queries/automation/versions';
import FieldDiffTable from './FieldDiffTable';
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

function ChangeTypes({ changes, filter, onSelect }: { changes: FieldChange[]; filter: Filter; onSelect: (next: Filter) => void }) {
    const { t } = useTranslation();
    const names = {
        added: t('automation_canvas.version_added', 'Added'),
        changed: t('automation_canvas.version_changed', 'Changed'),
        removed: t('automation_canvas.version_removed', 'Removed'),
        moved: t('automation_canvas.version_moved', 'Moved'),
    };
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

function ChangesBody({ selected, compare, diff, filter, onSelect }: Omit<Props, 'definition'> & {
    filter: Filter; onSelect: (next: Filter) => void;
}) {
    const { t } = useTranslation();
    const changes = diff.data?.changes ?? [];
    if (!compare) {
        return <p className="text-[var(--text-secondary)]">{t('automations.versions.firstVersion', 'This is the first version; there is nothing to compare with yet.')}</p>;
    }
    if (diff.isError) return <Retry message={t('automations.versions.diffFailed', 'The changes could not be loaded.')} onClick={() => diff.refetch()} />;
    if (diff.isLoading) return <div role="status" className="text-[var(--text-tertiary)]">{t('common.loading', 'Loading…')}</div>;
    if (!changes.length) {
        return <p className="text-[var(--text-secondary)]">{t('automations.versions.noChanges', 'No changes that affect how it runs.')}</p>;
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
            {filter && <div className="flex items-center justify-between text-[var(--text-secondary)]" role="status">
                <span>{t('automation_canvas.version_showing', 'Showing {shown} of {total} changes', { shown: rows.length, total: changes.length })}</span>
                <button type="button" onClick={() => onSelect(null)} className="inline-flex items-center gap-1 text-[var(--text-primary)] font-medium hover:underline">
                    <X size={14} />{t('automation_canvas.version_clear', 'Show all changes')}
                </button>
            </div>}
            <FieldDiffTable changes={rows} from={compare.version} to={selected.version} />
        </>
    );
}

export default function VersionChanges({ definition, diff, selected, compare }: Props) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<Filter>(null);
    const step = filter && 'stepId' in filter ? filter.stepId : undefined;
    const marks = diff.isError ? null : diff.data?.stepIds;
    return (
        <>
            {definition.isError
                ? <Retry message={t('automations.versions.loadFailed', 'This version could not be loaded.')} onClick={() => definition.refetch()} />
                : <VersionMiniCanvas definition={definition.data} selected={step}
                    added={marks?.added ?? []} changed={marks?.changed ?? []}
                    onFilter={id => setFilter(step === id ? null : { stepId: id })} />}
            <div className="flex flex-col gap-3">
                <ChangesBody {...{ selected, compare, diff, filter }} onSelect={setFilter} />
                <div className="flex items-center gap-2 text-xs text-[var(--text-tertiary)]">
                    <Info size={14} className="shrink-0" />
                    {t('automations.versions.layoutNote', "Layout and position changes don't count as a version; they are merged into the next real change.")}
                </div>
            </div>
        </>
    );
}
