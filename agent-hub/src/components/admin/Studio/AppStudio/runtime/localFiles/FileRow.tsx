import { memo, useEffect, useRef } from 'react';
import { CheckCircle2, File, FileWarning, LoaderCircle, RotateCw, ScanText, X, Trash2 } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { Translate } from '../actionRunner/core';
import type { FileQueue } from './queue';
import type { FileItem, Stage } from './types';
import { fileInfo } from './summary';
import { issueText } from './messages';
import { Control } from './controls';

export function stageLabel(t: Translate, stage: Stage) {
    switch (stage) {
        case 'ready': return t('studio_files.ready', 'To review');
        case 'approved': return t('studio_files.approved', 'Approved');
        case 'failed': return t('studio_files.failed', 'Failed');
        case 'cancelled': return t('studio_files.cancelled', 'Cancelled');
        case 'collected': return t('studio_files.collected', 'Added');
        case 'queued': return t('studio_files.queued', 'Queued');
        case 'processing': return t('studio_files.processing', 'Processing');
    }
}

function status(stage: Stage, scan: boolean) {
    switch (stage) {
        case 'approved': return <CheckCircle2 size={17} className="text-[var(--success-ink,var(--success))]" />;
        case 'processing': return <LoaderCircle size={17} className="motion-safe:animate-spin" />;
        case 'failed': return <FileWarning size={17} className="text-[var(--error-ink,var(--error))]" />;
        default: return scan ? <ScanText size={17} /> : <File size={17} />;
    }
}

function detail(t: Translate, item: FileItem) {
    if (item.error) return issueText(t, item.error);
    if (!item.pages.length) return Math.max(1, Math.ceil(item.file.size / 1024)) + ' kB';
    const { pages, scans, regions } = fileInfo(item, 0);
    return [
        t('studio_files.pages', 'Pages · {count}', { count: pages }),
        scans && t('studio_files.scans', 'Scans · {count}', { count: scans }),
        t('studio_files.regions', 'Regions · {count}', { count: regions }),
    ].filter(Boolean).join('   /   ');
}

interface RowProps {
    item: FileItem;
    selected: boolean;
    queue: FileQueue;
    remove?: (item: FileItem) => void;
    index: number;
    select?: (index: number) => void;
}

function RowActions({ item, queue, remove }: RowProps) {
    const { t } = useTranslation();
    const { id, stage } = item;
    const retry = stage === 'failed' ? t('studio_files.retry', 'Retry') : t('studio_files.resume', 'Resume');
    return <div className="flex shrink-0 gap-0.5">
        {(stage === 'failed' || stage === 'cancelled') &&
            <Control hint={retry} intent="bare" onClick={() => void queue.resume(stage, id)}><RotateCw size={15} /></Control>}
        {(stage === 'queued' || stage === 'processing') &&
            <Control hint={t('studio_files.cancel', 'Cancel')} intent="bare" onClick={() => queue.cancel(id)}><X size={15} /></Control>}
        {remove && <Control hint={t('studio_files.remove', 'Remove file')} intent="bare" onClick={() => remove(item)}><Trash2 size={15} /></Control>}
    </div>;
}

function FileRow(props: RowProps) {
    const { item, selected, select } = props;
    const { t } = useTranslation();
    const ref = useRef<HTMLLIElement>(null);
    const description = detail(t, item);
    const { stage } = item;
    useEffect(() => {
        const row = ref.current;
        const list = row?.parentElement;
        if (!selected || !row || !list) return;
        const top = row.offsetTop, end = top + row.offsetHeight;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (end > list.scrollTop + list.clientHeight) list.scrollTop = end - list.clientHeight;
    }, [selected]);
    return <li ref={ref} data-selected={selected}
        className="bfa-file_batch_queue__item flex min-w-0 items-center gap-1 border-l-[3px] border-transparent pr-1 hover:bg-[var(--bg-secondary)] data-[selected=true]:border-[var(--app-accent,var(--app-primary))] data-[selected=true]:bg-[color-mix(in_srgb,var(--app-accent,var(--app-primary))_8%,transparent)]">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-3 text-left" aria-current={selected} onClick={() => select?.(props.index)} disabled={!select}>
            <span className="shrink-0">{status(stage, item.pages.some(p => p.scan))}</span>
            <span className="min-w-0 flex-1">
                <bdi className="block truncate text-sm font-medium" title={item.file.name}>{item.file.name}</bdi>
                <span title={description} className="block truncate text-xs text-[var(--text-secondary)]">{description}</span>
            </span>
            <span data-stage={stage} className="bfa-file_batch_queue__status shrink-0 rounded px-1.5 py-1 text-[11px] font-medium tabular-nums text-[var(--text-secondary)] data-[stage=failed]:text-[var(--error-ink,var(--error))] data-[stage=approved]:text-[var(--success-ink,var(--success))]">
                {stage === 'processing' ? item.progress + '%' : stageLabel(t, stage)}
            </span>
        </button>
        {select && <RowActions {...props} />}
    </li>;
}

export default memo(FileRow);
