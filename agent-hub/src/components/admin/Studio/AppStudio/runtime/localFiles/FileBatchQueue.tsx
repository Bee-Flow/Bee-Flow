import { SearchField } from '@/ui/fields';
import { useCallback, useState } from 'react';
import { Files, ListFilter, RotateCw, Trash2, X } from 'lucide-react';
import useConfirm from '@/components/shared/useConfirm';
import useTranslation from '@/hooks/useTranslation';
import type { NodeProps } from '../components/appNode.types';
import type { FileQueue } from './queue';
import type { FileItem, QueueSummary } from './types';
import { useFileQueue } from './useFileQueue';
import { Control, DownloadControl } from './controls';
import FileRow, { stageLabel } from './FileRow';

interface QueueProps {
    queue: FileQueue;
    remove: boolean;
    download: boolean;
    originals: boolean;
}

function BatchActions({ queue, remove, download, originals }: QueueProps) {
    const { t } = useTranslation();
    const { summary } = queue.snapshot();
    const { confirm, confirmDialog } = useConfirm();
    async function clear() {
        const description = t('studio_files.clear_warning', 'Remove all files, edits and approvals from this session? Your originals stay on your device.');
        const title = t('studio_files.clear', 'Clear queue');
        if (await confirm({ title, description, destructive: true, confirmLabel: title })) queue.clear();
    }
    return <div className="bfa-file_batch_queue__actions flex flex-wrap items-center gap-1">
        {confirmDialog}
        {summary.busy && <Control onClick={() => queue.cancel()}>
            <X size={14} />{t('studio_files.cancel_all', 'Cancel pending')}
        </Control>}
        {summary.failed > 0 && <Control onClick={() => void queue.resume('failed')}>
            <RotateCw size={14} />{t('studio_files.retry_all', 'Retry failed ({count})', { count: summary.failed })}
        </Control>}
        {summary.cancelled > 0 && <Control onClick={() => void queue.resume('cancelled')}>{t('studio_files.resume', 'Resume')}</Control>}
        {download && (originals ? queue.snapshot().items.every(i => i.stage === 'collected') : summary.approved > 0) && summary.count > 0 && <DownloadControl queue={queue} originals={originals} />}
        {remove && summary.count > 0 && <Control intent="bare" onClick={clear} hint={t('studio_files.clear', 'Clear queue')}><Trash2 size={15} /></Control>}
    </div>;
}

function Progress({ summary }: { summary: QueueSummary }) {
    const { t } = useTranslation();
    const done = summary.approved + summary.ready + summary.failed;
    const label = t('studio_files.progress', '{done} of {total} processed', { done, total: summary.count });
    return <div className="bfa-file_batch_queue__progress flex min-w-0 items-center gap-2 px-4 pb-2 text-xs tabular-nums text-[var(--text-secondary)]">
        <progress max={summary.count} value={done} aria-label={label} className="h-1.5 min-w-8 flex-1 overflow-hidden rounded-full accent-[var(--app-accent,var(--app-primary))]" />
        <span role="status">{label}</span>
    </div>;
}

function visible(item: FileItem, filter: string, search: string) {
    if (!item.file.name.toLocaleLowerCase().includes(search)) return false;
    if (filter === 'scans') return item.pages.some(p => p.scan);
    if (filter === 'pending') return item.stage === 'processing' || item.stage === 'queued';
    return filter === '' || filter === item.stage;
}

interface FilterProps {
    summary: QueueSummary;
    search: string;
    filter: string;
    setSearch: (v: string) => void;
    setFilter: (v: string) => void;
}

function Filters({ summary, search, filter, setSearch, setFilter }: FilterProps) {
    const { t } = useTranslation();
    const label = t('studio_files.search', 'Find file');
    const all = t('studio_files.all', 'All files');
    const options = ['ready', 'approved', 'failed', 'cancelled'] as const;
    return <div className="bfa-file_batch_queue__filters flex flex-wrap gap-2 px-3 pb-3 text-xs">
        <SearchField label={label} value={search} onChange={setSearch} wrapperClassName="flex-[2_1_8rem]" />
        <label className="flex min-w-0 flex-[1_1_8rem] items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2 focus-within:ring-1">
            <ListFilter size={15} className="shrink-0" />
            <select aria-label={t('studio_files.filter', 'Filter files')} value={filter}
                className="min-w-0 flex-1 bg-[var(--bg-primary)] py-2 outline-none" onChange={e => setFilter(e.target.value)}>
                <option value="">{all} ({summary.count})</option>
                <option value="pending">{t('studio_files.pending', 'Pending')} ({summary.pending})</option>
                {options.map(s => <option key={s} value={s}>{stageLabel(t, s)} ({summary[s]})</option>)}
                <option value="scans">{t('studio_files.with_scans', 'With scans')} ({summary.scans})</option>
            </select>
        </label>
    </div>;
}

function List({ node }: NodeProps) {
    const { t } = useTranslation();
    const { queue, state, active, notify } = useFileQueue(node);
    const { confirm, confirmDialog } = useConfirm();
    const remove = useCallback(async (item: FileItem) => {
        const title = t('studio_files.remove', 'Remove file');
        const description = t('studio_files.remove_warning', 'Remove this file and its edits from the queue?');
        if (!item.pages.length || await confirm({ title, description, destructive: true, confirmLabel: title })) queue.remove(item.id);
    }, [confirm, queue, t]);
    const action = node.onRowClick;
    const select = useCallback((index: number) => {
        queue.select(index);
        if (action) notify(action);
    }, [action, notify, queue]);
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState('');
    const phrase = search.trim().toLocaleLowerCase();
    const contents = state.items.flatMap((item, index) => {
        if (!visible(item, filter, phrase)) return [];
        return [<FileRow key={item.id} index={index} queue={queue} item={item} remove={node.props?.allowRemove !== false ? remove : undefined}
            selected={item.id === state.selected?.id} select={active ? select : undefined} />];
    });
    return <>
        {confirmDialog}
        <Filters {...{ summary: state.summary, search, setSearch, filter, setFilter }} />
        {contents.length > 0 ? <ul className="bfa-file_batch_queue__list relative max-h-[28rem] min-h-0 divide-y divide-[var(--border-default)] overflow-y-auto overscroll-contain border-t border-[var(--border-default)]">
            {contents}
        </ul> : <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-6 text-xs text-[var(--text-secondary)]">
            {t('studio_files.no_results', 'No files match.')}
            <Control onClick={() => { setSearch(''); setFilter(''); }}>{t('studio_files.reset', 'Clear filters')}</Control>
        </div>}
    </>;
}

export default function FileBatchQueue({ node }: NodeProps) {
    const { t } = useTranslation();
    const { queue, state, active } = useFileQueue(node);
    const { summary } = state;
    const props = node.props ?? {};
    const title = typeof props.title === 'string' && props.title.trim() ? props.title : t('studio_files.files', 'Files');
    return <section className="bfa-file_batch_queue__root flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-[var(--app-radius,10px)] border border-[var(--border-default)] bg-[var(--bg-primary)] text-[var(--text-primary)]">
        <div className="bfa-file_batch_queue__header flex flex-wrap items-center justify-between gap-2 px-3 py-3">
            <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                <Files size={17} />{title}<span className="text-xs font-normal tabular-nums text-[var(--text-secondary)]">{summary.count}</span>
            </h3>
            {active && <BatchActions queue={queue} originals={props.downloadMode === 'originals'} remove={props.allowRemove !== false} download={props.allowDownload !== false} />}
        </div>
        {summary.busy && <Progress summary={summary} />}
        {summary.count > 0 ? <List node={node} /> :
            <p className="px-4 pb-5 text-sm text-[var(--text-secondary)]">{t('studio_files.empty', 'Add files to see their progress here.')}</p>}
    </section>;
}
