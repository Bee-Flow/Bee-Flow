import { paintPreview, usePreviewWidth } from './previewScale';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import SwipeSlider from '../components/pdfCompare/SwipeSlider';
import type { Box, Region, Sheet } from './types';
import { issueText } from './messages';
import { rectangle } from './regions';

export type View = 'regions' | 'copy' | 'original' | 'swipe';
interface PreviewProps {
    drawingDetection?: boolean;
    file: File;
    sheet: Sheet;
    index: number;
    view: View;
    zoom: number;
    loaded: (success: boolean) => void;
    drawingInCompare: boolean;
    onCopyPaint: (success: boolean) => void;
    edit?: (regions: Region[]) => void;
}

function position(r: Box): CSSProperties {
    return { top: r.y * 100 + '%', left: r.x * 100 + '%', width: r.width * 100 + '%', height: r.height * 100 + '%' };
}

type Drag = { x: number; y: number; id: number };
function point(e: PointerEvent<HTMLDivElement>): Drag {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - rect.x) / rect.width, y: (e.clientY - rect.y) / rect.height, id: e.pointerId };
}

// Keep the queue's original indices for removal and undo. A small contact
// can extend just outside the detected brand panel, so paint it above that
// larger target. Newly drawn masks stay on top in the order they were added.
function selectableLayers(regions: readonly Region[]) {
    const layers = regions.flatMap((r, i) => r.kind === 'cover' ? [] : [{ r, i }]);
    if (layers.some(({ r }) => r.kind === 'drawing')) {
        const area = ({ r }: typeof layers[number]) => r.kind === 'manual' ? 0 : r.width * r.height;
        layers.sort((a, b) => area(b) - area(a));
    }
    return layers;
}

function Drawing({ sheet, edit, showRegions }: Pick<PreviewProps, 'sheet' | 'edit'> & { showRegions: boolean }) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState<Box | null>(null);
    const start = useRef<Drag | null>(null);
    function begin(e: PointerEvent<HTMLDivElement>) {
        if (!edit || !e.isPrimary || e.button !== 0 || e.target !== e.currentTarget) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = point(e);
    }
    function clear(e: PointerEvent<HTMLDivElement>) {
        if (start.current?.id !== e.pointerId) return;
        start.current = null;
        setDraft(null);
    }
    function draw(e: PointerEvent<HTMLDivElement>, end: boolean) {
        const a = start.current;
        if (!a || e.pointerId !== a.id || !edit) return;
        const b = point(e);
        const box = rectangle(a.x, a.y, b.x, b.y);
        if (!end) { setDraft(box); return; }
        clear(e);
        if (box && box.width * sheet.width >= .5 && box.height * sheet.height >= .5) edit([...sheet.regions, { ...box, kind: 'manual' }]);
    }
    return <div data-drawing={!!edit} className="absolute inset-0 data-[drawing=true]:cursor-crosshair data-[drawing=true]:touch-none"
        onPointerDown={begin} onPointerMove={e => draw(e, false)} onPointerUp={e => draw(e, true)} onPointerCancel={clear} onLostPointerCapture={clear}>
        {showRegions && selectableLayers(sheet.regions).map(({ r, i }) =>
            <button type="button" className="bfa-pdf_redaction_editor__region absolute cursor-pointer border border-[var(--error)] bg-[var(--error)]/25 hover:bg-[var(--error)]/40 focus-visible:outline-2 focus-visible:outline-black"
                key={i} style={position(r)} disabled={!edit} aria-label={t('studio_files.delete_region', 'Remove region {number}', { number: i + 1 })}
                onClick={() => edit?.(sheet.regions.filter((_, n) => n !== i))} />)}
        {draft && <span className="pointer-events-none absolute border border-dashed border-[var(--error)] bg-[var(--error)]/20" style={position(draft)} />}
    </div>;
}

const ORIGINAL: readonly Region[] = [];

interface LayerProps {
    drawingDetection?: boolean;
    width: number;
    canvas: HTMLCanvasElement;
    regions: readonly Region[];
    split: number;
    onCopyPaint?: PreviewProps['onCopyPaint'];
}

function PreviewLayer({ canvas, width, regions, split, onCopyPaint, drawingDetection }: LayerProps) {
    const ref = useRef<HTMLCanvasElement>(null);
    useLayoutEffect(() => {
        const copy = ref.current;
        if (!copy) return;
        try {
            paintPreview(canvas, copy, regions, drawingDetection);
            onCopyPaint?.(true);
        } catch {
            // Clear any original pixels copied before the mask failed to paint.
            copy.width = width;
            onCopyPaint?.(false);
        }
    }, [canvas, width, regions, onCopyPaint, drawingDetection]);
    const clipPath = 'inset(0 0 0 ' + split + '%)';
    const height = Math.max(1, Math.round(canvas.height * width / canvas.width));
    return <canvas aria-hidden="true" ref={ref} style={{ clipPath }} width={width} height={height}
        className={onCopyPaint ? 'absolute inset-0 h-full w-full bg-white' : 'absolute inset-0 h-full w-full'} />;
}

function PreviewLayers({ canvas, regions, split, onCopyPaint, drawingDetection }: Omit<LayerProps, 'width'>) {
    const width = usePreviewWidth(canvas);
    if (!width) return null;
    return <>
        {width < canvas.width && (!onCopyPaint || split > 0) &&
            <PreviewLayer canvas={canvas} width={width} regions={ORIGINAL} split={0} />}
        {onCopyPaint && <PreviewLayer canvas={canvas} width={width} regions={regions} drawingDetection={drawingDetection} split={split} onCopyPaint={onCopyPaint} />}
    </>;
}

function usePreview({ file, index, sheet, loaded }: PreviewProps) {
    const host = useRef<HTMLDivElement>(null);
    const [canvas, setCanvas] = useState<HTMLCanvasElement>();
    const [failure, setFailure] = useState(false);
    const covers = useRef(sheet.regions.filter(r => r.kind === 'cover'));
    useEffect(() => {
        const ctrl = new AbortController();
        const target = host.current;
        const { signal } = ctrl;
        let releasePage: (() => void) | undefined;
        async function render() {
            const pdf = await import('./pdf');
            const image = await pdf.withPdf(file, signal, async doc =>
                pdf.bitmap(await doc.getPage(index + 1), signal, 16_000_000, covers.current));
            if (signal.aborted || !target) { pdf.release(image); return; }
            image.className = 'block h-auto w-full';
            target.replaceChildren(image);
            releasePage = () => { image.remove(); pdf.release(image); };
            setCanvas(image);
            loaded(true);
        }
        void render().catch(() => {
            if (!signal.aborted) { setFailure(true); loaded(false); }
        });
        return () => { ctrl.abort(); releasePage?.(); };
    }, [file, index, loaded]);
    return { host, canvas, failure };
}

/** The parent resets this component (and all pointer state) on a page change. */
export default function PagePreview(props: PreviewProps) {
    const { t } = useTranslation();
    const { host, canvas, failure } = usePreview(props);
    const { sheet, view, zoom, edit, drawingInCompare, onCopyPaint } = props;
    const [split, setSplit] = useState(0);
    const comparison = view === 'swipe';
    const showCopy = comparison || view === 'copy';
    const copySplit = comparison ? split : 0;
    const showDrawing = view === 'regions' || (comparison && drawingInCompare && !!edit);
    const size = { width: zoom ? zoom + '%' : 'min(100%, ' + (60 * sheet.width / sheet.height) + 'dvh)' };
    return <div className="bfa-pdf_redaction_editor__page max-h-[68dvh] min-h-36 overflow-auto overscroll-contain bg-[var(--bg-tertiary)] p-3">
        {!canvas && <div role="status" className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--text-secondary)]">
            {failure ? issueText(t, 'render') : <><LoaderCircle className="motion-safe:animate-spin" size={16} />{t('studio_files.rendering', 'Rendering page…')}</>}
        </div>}
        <div className="relative mx-auto bg-white shadow-sm" style={size}>
            <div ref={host} className={showCopy && copySplit === 0 ? 'invisible' : undefined} />
            {canvas && <>
                <PreviewLayers drawingDetection={props.drawingDetection} canvas={canvas} regions={sheet.regions} split={copySplit} onCopyPaint={showCopy ? onCopyPaint : undefined} />
                {showDrawing && <Drawing sheet={sheet} edit={edit} showRegions={view === 'regions'} />}
                {comparison && <SwipeSlider value={split} onChange={setSplit} label={t('studio_files.compare', 'Compare original and copy')} />}
            </>}
        </div>
    </div>;
}
