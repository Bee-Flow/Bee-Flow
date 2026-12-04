// One page of a Word file or a PDF in the file panel, with the PDF's text layer: the person selects
// text (or clicks a line) to point at it, and on a PDF drags an area on the page outside the text.
// Shift / Ctrl / Cmd adds to what is selected. The page is a Tab stop: Enter asks about the selection.
// What is selected stays outlined on the page (the browser's own highlight goes once the composer
// takes the cursor), and "Ask about this" sits outside it. On a Word page a selected quote is marked
// over every line of the paragraphs it lies in, once the server named them (the text layer has one
// run per line, so the quote alone covers only the line it was taken from).
import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import useTranslation from '@/hooks/useTranslation';
import ViewerPage from '@/components/shared/pdf/ViewerPage';
import type { PdfDocHandle } from '@/components/shared/pdf/pdfTypes';
import type { Box, WordParagraph } from '@/api/queries/filePreviews';
import { rectBetween, type SelectedItem } from './fileSelection';
import { AskButton, Outline, PAGE_FOCUS_RING, boxStyle } from './overlayParts';
import { addTextItem, areaItem, lineNear, quoteOfLine, quoteOfSelection } from './textSelection';
import WordFlashOutlines from './WordFlashOutlines';

const DRAG_START = 0.01;

export interface TextPageProps {
    doc: PdfDocHandle;
    pageNumber: number;
    width: number;
    height: number;
    root: HTMLElement | null;
    onAspect: (pageNumber: number, aspect: number) => void;
    /** A PDF: areas can be dragged and chips name the page. */
    pdf: boolean;
    selectable: boolean;
    selected: readonly SelectedItem[];
    onSelect: (items: SelectedItem[]) => void;
    askHere: boolean;
    onAsk: () => void;
    /** Paragraphs a new version of a Word file changed, outlined for a moment where they are on this page. */
    flashParagraphs?: readonly WordParagraph[];
    /** A Word page: the paragraphs each selected quote lies in, by the quote's ref. */
    quoteParagraphs?: Readonly<Record<string, readonly WordParagraph[]>>;
}

const additiveOf = (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => e.shiftKey || e.ctrlKey || e.metaKey;
const onTextSpan = (target: EventTarget | null) => target instanceof Element && !!target.closest('[data-pdf-text-layer] span');

function pointIn(e: ReactPointerEvent<HTMLElement>): { x: number; y: number } {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1))), y: Math.min(1, Math.max(0, (e.clientY - r.top) / (r.height || 1))) };
}

const NO_PARAGRAPHS: readonly WordParagraph[] = [];
const NO_BOXES: readonly Box[] = [];

/** The lines of text drawn on the page an element holds, as fractions of the page: what "Ask about this" leaves free. */
function lineBoxesOf(el: HTMLElement | null): readonly Box[] {
    const page = el?.querySelector('[data-pdf-viewer-page]') ?? el?.closest('[data-pdf-viewer-page]');
    const r = page?.getBoundingClientRect();
    if (!page || !r?.width || !r.height) return NO_BOXES;
    const out: Box[] = [];
    for (const span of page.querySelectorAll('[data-pdf-text-layer] span')) {
        if (!span.textContent?.trim()) continue;
        const s = span.getBoundingClientRect();
        if (s.width && s.height) out.push([(s.left - r.left) / r.width, (s.top - r.top) / r.height, s.width / r.width, s.height / r.height]);
    }
    return out;
}

/** One selected item's outline: a quote over the paragraphs it lies in when they are known, else its own box. */
function ItemOutline({ item, paragraphs }: { item: SelectedItem; paragraphs: readonly WordParagraph[] | undefined }) {
    if (item.role === 'quote' && paragraphs?.length) return <WordFlashOutlines paragraphs={paragraphs} kind="quote" refName={item.ref} fallback={item.box} />;
    return item.box ? <Outline box={item.box} kind={item.role === 'area' ? 'selected' : 'quote'} refName={item.ref} /> : null;
}

function TextPageOverlay({ page, selected, drag, askHere, onAsk, pagePx, flashParagraphs = NO_PARAGRAPHS, quoteParagraphs, lines = NO_BOXES }: {
    page: number; selected: readonly SelectedItem[]; drag: Box | null; askHere: boolean; onAsk: () => void; pagePx: { w: number; h: number };
    flashParagraphs?: readonly WordParagraph[];
    quoteParagraphs?: Readonly<Record<string, readonly WordParagraph[]>>;
    /** The page's lines of text, read when something was selected on it: "Ask about this" covers none of them. */
    lines?: readonly Box[];
}) {
    const here = selected.filter((i) => i.slide === page);
    const boxes = here.map((i) => i.box).filter((b): b is Box => !!b);
    return (
        <div className="pointer-events-none absolute inset-0" data-text-overlay={page}>
            {flashParagraphs.length > 0 && <WordFlashOutlines paragraphs={flashParagraphs} />}
            {here.map((i) => <ItemOutline key={i.ref} item={i} paragraphs={quoteParagraphs?.[i.ref]} />)}
            {drag && <div aria-hidden="true" className="absolute border border-[#1d4ed8] bg-[#1d4ed8]/10 shadow-[0_0_0_1px_#ffffff]" style={boxStyle(drag)} />}
            {askHere && here.length > 0 && <AskButton selected={boxes.length ? boxes : [[0, 0, 1, 0]]} page={pagePx} onAsk={onAsk} avoid={lines} />}
        </div>
    );
}

export default function TextPage(p: TextPageProps) {
    const { t } = useTranslation();
    const [drag, setDrag] = useState<Box | null>(null);
    const [lines, setLines] = useState<readonly Box[]>(NO_BOXES);
    const start = useRef<{ x: number; y: number; area: boolean; touch: boolean } | null>(null);

    const down = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!p.selectable || e.button !== 0) return;
        const area = p.pdf && !onTextSpan(e.target);
        // Dragging an area must not also select text; on the text itself the browser selects as usual.
        if (area) {
            e.preventDefault();
            e.currentTarget.focus({ preventScroll: true });
        }
        start.current = { ...pointIn(e), area, touch: e.pointerType === 'touch' };
    };
    const move = (e: ReactPointerEvent<HTMLDivElement>) => {
        const s = start.current;
        if (!s?.area) return;
        const q = pointIn(e);
        if (Math.abs(q.x - s.x) > DRAG_START || Math.abs(q.y - s.y) > DRAG_START) setDrag(rectBetween(s, q));
    };
    const up = (e: ReactPointerEvent<HTMLDivElement>) => {
        const s = start.current;
        start.current = null;
        if (!p.selectable || !s) return;
        const additive = additiveOf(e);
        setLines(lineBoxesOf(e.currentTarget));
        if (drag) {
            const item = areaItem(p.pageNumber, drag);
            setDrag(null);
            if (item) p.onSelect(addTextItem(p.selected, item, additive));
            return;
        }
        const selection = typeof window !== 'undefined' ? window.getSelection() : null;
        // A finger beside a line (within LINE_REACH_PX of its middle) still takes it: a line is a target of 32 px at least.
        const near = s.touch ? lineNear(e.currentTarget, e.clientX, e.clientY) : null;
        const item = quoteOfSelection(selection, p.pdf) ?? (s.area && !near ? null : quoteOfLine(onTextSpan(e.target) ? e.target : near, p.pdf));
        if (!item) return;
        selection?.removeAllRanges();
        p.onSelect(addTextItem(p.selected, item, additive));
    };
    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'Enter' && p.selected.length) { e.preventDefault(); p.onAsk(); }
    };
    const label = p.pdf
        ? t('chat_file_viewer.text_area_label', 'Page {page}. Select text or drag an area to ask about it or have it changed.', { page: p.pageNumber })
        : t('chat_file_viewer.text_label', 'Page {page}. Select text to ask about it or have it changed.', { page: p.pageNumber });
    return (
        <div
            className={`rounded-sm ${PAGE_FOCUS_RING}`}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onKeyDown={onKeyDown}
            tabIndex={p.selectable ? 0 : -1}
            role={p.selectable ? 'group' : undefined}
            aria-label={p.selectable ? label : undefined}
            data-text-page={p.pageNumber}
        >
            <ViewerPage
                doc={p.doc}
                pageNumber={p.pageNumber}
                width={p.width}
                height={p.height}
                rotation={0}
                textLayer
                root={p.root}
                onAspect={p.onAspect}
                onError={() => { /* one page that does not draw leaves the others */ }}
                overlay={<TextPageOverlay page={p.pageNumber} selected={p.selected} drag={drag} askHere={p.askHere} onAsk={p.onAsk} pagePx={{ w: p.width, h: p.height }} flashParagraphs={p.flashParagraphs} quoteParagraphs={p.quoteParagraphs} lines={lines} />}
            />
        </div>
    );
}
