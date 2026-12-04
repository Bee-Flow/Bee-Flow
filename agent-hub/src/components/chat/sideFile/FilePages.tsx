// The pages of the file panel, one under the other. The PDF is drawn by the shared pdf.js pages
// (components/shared/pdf). A presentation's page gets its selection layer from the hit map (and its
// height from the map's aspect, so nothing jumps when it is drawn); a Word file's or a PDF's page
// gets its text layer, where the person selects text (TextPage).
//
// The place in the pages is kept per file across versions (`scroll`): a new version opens at the
// same page and offset. When a change is outlined and none of its outlines is in view, the first is
// scrolled into view first. In a narrow panel "+" and "−" zoom the pages, and a double tap or double click zooms
// without changing the selection (what its first click picked is put back).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import ViewerPage from '@/components/shared/pdf/ViewerPage';
import type { WordParagraph } from '@/api/queries/filePreviews';
import { useElementSize } from '@/components/shared/pdf/useElementSize';
import { usePdfDocument, type OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import FilePageOverlay from './FilePageOverlay';
import TextPage from './TextPage';
import { pageOf, type HitMap, type SelectedItem } from './fileSelection';
import usePinchZoom, { MAX_ZOOM, MIN_ZOOM } from './usePinchZoom';
import PageZoomButtons, { NARROW_PAGES_PX } from './PageZoomButtons';

/** Height / width of a page before it says (a 16:9 slide). */
const DEFAULT_ASPECT = 0.5625;
const GUTTER = 48;
/** Clicks this close together are one double click: the selection before the first one is what it puts back. */
const DOUBLE_CLICK_MS = 500;

/** How the pages are selected on: objects from a hit map, text of a Word file, text and areas of a PDF. */
type PagesMode = 'objects' | 'words' | 'pdf';

/** A place in the pages: the page (1-based) and how far below its top, in px. */
export interface PagesPlace { page: number; offset: number }

export interface PagesScroll {
    get: () => PagesPlace | null;
    set: (place: PagesPlace) => void;
}

interface FilePagesProps {
    blob: Blob;
    openPdf?: OpenPdf;
    mode: PagesMode;
    map: HitMap | null;
    selectable: boolean;
    selected: readonly SelectedItem[];
    flash: readonly string[];
    /** The text of a Word file's changed paragraphs (the refs in `flash`), found on the pages by it. */
    flashParagraphs?: readonly WordParagraph[];
    /** A Word file: the paragraphs each selected quote lies in, by the quote's ref. */
    quoteParagraphs?: Readonly<Record<string, readonly WordParagraph[]>>;
    onSelect: (items: SelectedItem[]) => void;
    onAsk: () => void;
    /** The floating "Ask about this" (the phone viewer has its own bar instead). */
    floatingAsk: boolean;
    /** Shown instead when the PDF cannot be opened. */
    failedView: ReactNode;
    scroll?: PagesScroll;
    onPageCount?: (count: number) => void;
    /** What the pages are called; where nothing on them can be pointed at, the box is a Tab stop (it scrolls with the arrow keys). */
    label?: string;
}

const slots = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-page-slot]')];

function placeOf(root: HTMLElement): PagesPlace | null {
    let found: PagesPlace | null = null;
    for (const el of slots(root)) {
        if (el.offsetTop > root.scrollTop && found) break;
        found = { page: Number(el.dataset.pageSlot), offset: Math.max(0, root.scrollTop - el.offsetTop) };
    }
    return found;
}

function inView(el: HTMLElement, root: HTMLElement): boolean {
    const a = el.getBoundingClientRect();
    const r = root.getBoundingClientRect();
    return a.bottom > r.top && a.top < r.bottom;
}

/** Keep the place across versions; bring an outlined change into view before its moment starts. */
function usePlace(root: HTMLElement | null, shown: object | null, scroll: PagesScroll | undefined, flash: readonly string[]) {
    // The document the place was last restored for: a new version (a new document) is restored again.
    const restored = useRef<object | null>(null);
    const ready = !!shown;
    useLayoutEffect(() => {
        if (!root || !shown || restored.current === shown) return;
        restored.current = shown;
        const place = scroll?.get();
        const slot = place ? root.querySelector<HTMLElement>(`[data-page-slot="${place.page}"]`) : null;
        if (place && slot) root.scrollTo?.({ top: slot.offsetTop + place.offset });
    }, [root, shown, scroll]);
    const flashKey = flash.join(' ');
    useLayoutEffect(() => {
        if (!root || !ready || !flashKey) return;
        const outlines = [...root.querySelectorAll<HTMLElement>('[data-outline="flash"]')];
        if (!outlines.length || outlines.some((o) => inView(o, root))) return;
        const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        outlines[0]?.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    }, [root, ready, flashKey]);
    return () => { if (root && scroll) { const place = placeOf(root); if (place) scroll.set(place); } };
}

/**
 * The selection as the pages pass it on, remembering what it was before a click; a double tap or double click (which
 * zooms) puts that back, so zooming never leaves a line selected.
 */
function useSelectKeptOnZoom(selected: readonly SelectedItem[], onSelect: (items: SelectedItem[]) => void) {
    const before = useRef<{ items: SelectedItem[]; at: number } | null>(null);
    const select = (items: SelectedItem[]) => {
        const now = Date.now();
        if (!before.current || now - before.current.at > DOUBLE_CLICK_MS) before.current = { items: [...selected], at: now };
        onSelect(items);
    };
    const putBack = () => {
        const was = before.current;
        before.current = null;
        if (was && Date.now() - was.at <= DOUBLE_CLICK_MS) onSelect(was.items);
    };
    return { select, putBack };
}

export default function FilePages(p: FilePagesProps) {
    const { t } = useTranslation();
    // A new version of the file keeps the pages of the previous one on screen until it is open (each page is then
    // drawn over in place); another file is another FilePages (SideFileView keys it by name).
    const doc = usePdfDocument(p.blob, p.openPdf, { holdPrevious: true });
    const [size, measure] = useElementSize();
    const [root, setRoot] = useState<HTMLDivElement | null>(null);
    const [aspects, setAspects] = useState<Record<number, number>>({});
    const onAspect = useCallback((n: number, aspect: number) => {
        setAspects((prev) => (prev[n] === aspect ? prev : { ...prev, [n]: aspect }));
    }, []);
    const ref = useCallback((el: HTMLDivElement | null) => { setRoot(el); measure(el); }, [measure]);
    const [content, setContent] = useState<HTMLDivElement | null>(null);
    // Pinch and double tap on a touch screen draw the pages wider (usePinchZoom); the selection layers follow the width.
    const narrow = size.w > 0 && size.w < NARROW_PAGES_PX;
    const kept = useSelectKeptOnZoom(p.selected, p.onSelect);
    const { zoom, zoomStep } = usePinchZoom(root, content, p.blob, { onDoubleTap: kept.putBack, mouseDoubleClick: narrow });
    const width = Math.max(0, size.w - GUTTER) * zoom;
    const count = doc.doc?.numPages ?? 0;
    const onScroll = usePlace(root, width > 0 ? doc.doc : null, p.scroll, p.flash);
    const reportCount = p.onPageCount;
    useEffect(() => { if (count) reportCount?.(count); }, [count, reportCount]);

    if (doc.status === 'error') return <>{p.failedView}</>;
    const last = p.selected.length ? p.selected[p.selected.length - 1] as SelectedItem : null;
    const page = (n: number) => {
        const hit = p.mode === 'objects' ? pageOf(p.map, n) : null;
        const height = Math.round(width * (hit ? 1 / hit.aspect : aspects[n] ?? DEFAULT_ASPECT));
        const askHere = p.floatingAsk && !!last && (hit ? hit.slide === last.slide : last.slide === n);
        const pdfDoc = doc.doc as NonNullable<typeof doc.doc>;
        if (p.mode !== 'objects') {
            return (
                <TextPage doc={pdfDoc} pageNumber={n} width={width} height={height} root={root} onAspect={onAspect} pdf={p.mode === 'pdf'}
                    selectable={p.selectable} selected={p.selected} onSelect={kept.select} askHere={askHere} onAsk={p.onAsk}
                    flashParagraphs={p.mode === 'words' ? p.flashParagraphs : undefined} quoteParagraphs={p.mode === 'words' ? p.quoteParagraphs : undefined} />
            );
        }
        return (
            <ViewerPage doc={pdfDoc} pageNumber={n} width={width} height={height} rotation={0} textLayer={p.selectable} root={root} onAspect={onAspect}
                onError={() => { /* one page that does not draw leaves the others */ }}
                overlay={(
                    <FilePageOverlay page={hit} pagePx={{ w: width, h: height }} selectable={p.selectable} selected={p.selected} flash={p.flash}
                        onSelect={kept.select} askHere={askHere} onAsk={p.onAsk} />
                )} />
        );
    };
    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            <div ref={ref} onScroll={onScroll} data-testid="file-pages" data-zoom={zoom > 1 ? zoom.toFixed(2) : undefined}
                role="region" aria-label={p.label} tabIndex={p.selectable ? undefined : 0}
                className={`relative flex-1 overflow-y-auto ${zoom > 1 ? 'overflow-x-auto' : 'overflow-x-hidden'} [touch-action:pan-x_pan-y] px-6 py-5 custom-scrollbar bg-[var(--bg-secondary)] outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)]`}>
                <div ref={setContent} className="w-max min-w-full">
                    {doc.doc && width > 0 && Array.from({ length: count }, (_, i) => i + 1).map((n) => (
                        <div key={n} className="mb-5" data-page-slot={n}>
                            {page(n)}
                            {/* On a narrow panel the zoom buttons float at the right: the number stands at the left. */}
                            <div className={`mt-1 select-none text-xs text-[var(--text-secondary)] ${narrow ? 'text-left' : 'text-right'}`} aria-hidden="true">
                                {t('chat_file_viewer.page_of', '{page} / {count}', { page: n, count })}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
            {narrow && doc.doc && <PageZoomButtons zoom={zoom} min={MIN_ZOOM} max={MAX_ZOOM} onStep={zoomStep} />}
        </div>
    );
}
