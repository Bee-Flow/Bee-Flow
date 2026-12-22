import { ChevronLeft, ChevronRight, Maximize, ZoomIn, ZoomOut, RotateCcw, Scan, Pencil } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { View } from './PagePreview';
import { Control } from './controls';
import type { FileItem, Region } from './types';

interface Tools {
    item: FileItem;
    index: number;
    jump: (index: number) => void;
    view: View;
    setView: (mode: View) => void;
    zoom: number;
    setZoom: (percent: number) => void;
    drawingInCompare: boolean;
    toggleDrawing: () => void;
    edit?: (regions: Region[]) => void;
}

function Pages({ item, index, jump }: Tools) {
    const { t } = useTranslation();
    return <div className="flex items-center gap-1">
        <Control disabled={index === 0} onClick={() => jump(index - 1)} intent="bare" hint={t('studio_files.previous', 'Previous page')}><ChevronLeft size={16} /></Control>
        <select value={index} aria-label={t('studio_files.page', 'Page')} onChange={e => jump(Number(e.target.value))}
            className="bg-[var(--bg-primary)] py-1 text-xs tabular-nums">
            {item.pages.map((p, i) => <option value={i} key={i}>{i + 1} / {item.pages.length}{p.approved ? ' ✓' : ''}</option>)}
        </select>
        <Control disabled={index === item.pages.length - 1} onClick={() => jump(index + 1)} intent="bare" hint={t('studio_files.next', 'Next page')}><ChevronRight size={16} /></Control>
    </div>;
}

function Modes({ view, setView }: Tools) {
    const { t } = useTranslation();
    const modes: [View, string][] = [
        ['regions', t('studio_files.markings', 'Regions')], ['original', t('studio_files.original', 'Original')],
        ['copy', t('studio_files.copy', 'Copy')], ['swipe', t('studio_files.swipe', 'Compare')],
    ];
    return <div className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg bg-[var(--bg-secondary)] p-0.5 text-xs">
        {modes.map(([value, name]) => <button key={value} type="button" onClick={() => setView(value)} aria-pressed={value === view}
            className="rounded-md px-2 py-1.5 font-medium text-[var(--text-secondary)] aria-pressed:bg-[var(--bg-primary)] aria-pressed:text-[var(--text-primary)] aria-pressed:shadow-sm">
            {name}
        </button>)}
    </div>;
}

function Zoom({ zoom, setZoom }: Tools) {
    const { t } = useTranslation();
    return <div className="inline-flex items-center gap-0.5 text-xs">
        <Control disabled={zoom === 50} intent="bare" onClick={() => setZoom((zoom || 100) - 25)} hint={t('studio_files.zoom_out', 'Zoom out')}><ZoomOut size={15} /></Control>
        <Control intent="bare" hint={t('studio_files.fit', 'Fit page')} onClick={() => setZoom(0)}>
            {zoom ? zoom + '%' : <Maximize size={14} />}
        </Control>
        <Control disabled={zoom >= 400} intent="bare" onClick={() => setZoom((zoom || 100) + 25)} hint={t('studio_files.zoom_in', 'Zoom in')}><ZoomIn size={15} /></Control>
    </div>;
}

export default function PreviewTools(props: Tools) {
    const { t } = useTranslation();
    const { item, index, edit, view, drawingInCompare, toggleDrawing } = props;
    const { regions, scan } = item.pages[index];
    const last = regions.map(r => r.kind !== 'cover').lastIndexOf(true);
    return <>
        <div className="bfa-pdf_redaction_editor__header flex flex-wrap items-center justify-between gap-1 px-3 pt-2">
            <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                {scan && <Scan className="shrink-0" size={16} />}
                <bdi title={item.file.name} className="truncate">{item.file.name}</bdi>
            </h3>
            <Pages {...props} />
        </div>
        <div className="bfa-pdf_redaction_editor__tools flex flex-wrap items-center justify-between gap-1 px-3 py-2">
            <Modes {...props} />
            <div className="flex items-center gap-1">
                {view === 'swipe' && edit && <Control intent={drawingInCompare ? 'primary' : 'bare'} aria-pressed={drawingInCompare}
                    hint={t('studio_files.draw_mask', 'Draw mask')} onClick={toggleDrawing}><Pencil size={15} /></Control>}
                {edit && <Control disabled={last < 0} intent="bare" hint={t('studio_files.undo', 'Remove last region')}
                    onClick={() => edit(regions.filter((_, n) => n !== last))}><RotateCcw size={15} /></Control>}
                <Zoom {...props} />
            </div>
        </div>
    </>;
}
