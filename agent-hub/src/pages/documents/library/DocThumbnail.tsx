// A library card's miniature (thumbnailData.ts says what each type shows). The page or slide is drawn by
// the real composed HTML in a frame that runs nothing (a deck runs only its own fit script: it has no
// same-origin access either), scaled down to the card; the frame is a picture, so it takes no focus and
// no clicks. A page is shown from its top, its margins cut off, so its heading can be read and nothing in
// its text column (an address on the right) is cut; it lies on a neutral grey desk, and is dimmed a
// little in dark so white paper does not glare.
// Until the card is on screen, while it loads, when there is nothing written yet, and when it cannot
// be drawn (a locked document, an archived notebook) the card shows its type's icon instead.

import { useLayoutEffect, useRef } from 'react';
import useNearScreen from '@/hooks/useNearScreen';
import type { LibraryRow } from '../documentQueries';
import { docTypeLook } from './docTypeLook';
import { DECK_FRAME_WIDTH, DECK_WIDTH, PAPER_WIDTH, useThumbnail, type Thumb } from './thumbnailData';

/** Of an A4 page's 60 px margin, this much is cut off at the left and the top of the miniature. */
const PAPER_CROP = 40;
/** How much of the page's width the miniature shows: the whole text column, the right margin cut as the left one. */
const PAPER_VIEW = PAPER_WIDTH - 2 * PAPER_CROP;

/**
 * A frame `width` px wide, scaled so that `view` px of it (the whole width when left out) fill the box's
 * width; its height reaches the box's bottom. `crop` px of the page's own margin are cut off at the left
 * and the top. Sized from the box by hand (a ResizeObserver), so no inline style object is needed.
 */
function ScaledFrame({ html, width, scripts, title, crop = 0, view }: { html: string; width: number; scripts: boolean; title: string; crop?: number; view?: number }) {
    const boxRef = useRef<HTMLDivElement | null>(null);
    const frameRef = useRef<HTMLIFrameElement | null>(null);
    useLayoutEffect(() => {
        const box = boxRef.current;
        const frame = frameRef.current;
        if (!box || !frame) return undefined;
        const fit = () => {
            const scale = box.clientWidth / (view ?? width) || 0;
            frame.style.width = `${width + (scripts ? DECK_FRAME_WIDTH - DECK_WIDTH : 0)}px`;
            frame.style.height = `${scale ? Math.ceil(box.clientHeight / scale) + crop : 0}px`;
            frame.style.transform = `translate(${-crop * scale}px, ${-crop * scale}px) scale(${scale})`;
        };
        fit();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(fit);
        observer.observe(box);
        return () => observer.disconnect();
    }, [width, scripts, crop, view]);
    return (
        <div ref={boxRef} className="absolute inset-0 overflow-hidden">
            <iframe ref={frameRef} title={title} aria-hidden="true" tabIndex={-1} srcDoc={html}
                sandbox={scripts ? 'allow-scripts' : ''}
                className="thumb-frame pointer-events-none absolute left-0 top-0 origin-top-left border-0" />
        </div>
    );
}

/** The first cells, as the sheet shows them: column letters, row numbers, values. */
function MiniSheet({ thumb }: { thumb: Extract<Thumb, { kind: 'sheet' }> }) {
    return (
        <table className="w-full table-fixed border-collapse text-[10px] leading-[17px] text-[#1f2937]">
            <thead>
                <tr className="bg-[#eef2ef] text-[#667085]">
                    <th className="w-6 border border-[#e4e7ec] font-normal" />
                    {thumb.columns.map((c) => <th key={c} className="border border-[#e4e7ec] font-normal">{c}</th>)}
                </tr>
            </thead>
            <tbody>
                {thumb.rows.map((cells, r) => (
                    <tr key={r}>
                        <td className="border border-[#e4e7ec] bg-[#eef2ef] text-center text-[#667085]">{r + 1}</td>
                        {cells.map((value, c) => <td key={c} className="truncate border border-[#e4e7ec] px-1">{value}</td>)}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

/** The picture itself: a sheet of paper, a slide, or a grid of cells, on the card's desk. */
export function Drawn({ thumb, title }: { thumb: Exclude<Thumb, { kind: 'blank' }>; title: string }) {
    if (thumb.kind === 'sheet') {
        return (
            <span className="thumb-sheet absolute inset-x-[9%] top-4 bottom-0 overflow-hidden rounded-t-[4px] bg-white shadow-[0_1px_3px_rgba(27,26,23,.16)]">
                <MiniSheet thumb={thumb} />
            </span>
        );
    }
    if (thumb.kind === 'deck') {
        return (
            <span className="thumb-sheet absolute inset-x-[9%] top-1/2 aspect-video -translate-y-1/2 overflow-hidden rounded-[4px] bg-white shadow-[0_1px_3px_rgba(27,26,23,.2)]">
                <ScaledFrame html={thumb.html} width={DECK_WIDTH} scripts title={title} />
            </span>
        );
    }
    return (
        <span className="thumb-sheet absolute inset-x-[11%] top-4 bottom-0 overflow-hidden rounded-t-[4px] bg-white shadow-[0_1px_3px_rgba(27,26,23,.16)]">
            <ScaledFrame html={thumb.html} width={PAPER_WIDTH} scripts={false} title={title} crop={PAPER_CROP} view={PAPER_VIEW} />
        </span>
    );
}

/** What a miniature is drawn from: a library row, or a project's document or notebook in that shape. */
export type ThumbnailRow = Pick<LibraryRow, 'id' | 'docType' | 'kind' | 'versionId' | 'updatedAt'> & { name: string };

/** A page or slide's markup as it is drawn: a place's own change to it (the Templates tab shows a gap as its label). */
type PageMarkup = (html: string) => string;

const shownThumb = (thumb: Thumb, page?: PageMarkup): Thumb => (page && (thumb.kind === 'paper' || thumb.kind === 'deck') ? { ...thumb, html: page(thumb.html) } : thumb);

export default function DocThumbnail({ row, page }: { row: ThumbnailRow; page?: PageMarkup }) {
    const ref = useRef<HTMLSpanElement | null>(null);
    const near = useNearScreen(ref);
    const thumb = useThumbnail(row, near);
    const look = docTypeLook(row);
    const Icon = look.icon;
    return (
        <span ref={ref} aria-hidden="true" data-testid={`library-thumb-${row.id}`}
            className={`relative block aspect-[4/3] w-full overflow-hidden ${look.desk}`}>
            {thumb.data && thumb.data.kind !== 'blank' ? <Drawn thumb={shownThumb(thumb.data, page) as Exclude<Thumb, { kind: 'blank' }>} title={row.name} /> : (
                <span className={`absolute inset-0 flex items-center justify-center ${thumb.isFetching ? 'animate-pulse' : ''}`}>
                    <Icon className={`size-9 opacity-70 ${look.ink}`} strokeWidth={1.5} />
                </span>
            )}
        </span>
    );
}
