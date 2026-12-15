import type { FileInfo, FileItem, QueueSummary } from './types';

export function fileInfo(item: FileItem, index: number): FileInfo {
    return {
        id: item.id, index, stage: item.stage, pages: item.pages.length, approved: item.stage === 'approved',
        regions: item.pages.reduce((n, p) => n + p.regions.length, 0),
        scans: item.pages.filter(p => p.scan).length,
    };
}

/** The only part of the queue visible to app formulas and custom blocks. */
export function summarize(items: readonly FileItem[], selected?: FileItem): QueueSummary {
    const out: QueueSummary = {
        count: items.length, pending: 0, ready: 0, approved: 0, failed: 0, cancelled: 0, scans: 0,
        busy: false, selected: selected ? fileInfo(selected, items.indexOf(selected)) : null,
    };
    for (const item of items) {
        if (item.pages.some(p => p.scan)) out.scans++;
        switch (item.stage) {
            case 'processing':
            case 'queued':
                out.busy = true;
                out.pending++;
                break;
            case 'ready':
            case 'approved':
            case 'failed':
            case 'cancelled':
                out[item.stage]++;
                break;
        }
    }
    return out;
}

export function approved(item: FileItem) {
    return item.stage === 'approved' && item.pages.length > 0
        && item.pages.every(page => page.approved) && item.pages.some(page => page.regions.length > 0);
}
