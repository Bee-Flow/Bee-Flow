// A library card's miniature (thumbnailData.ts says what each type shows). The page or slide is drawn by
// the real composed HTML in a frame that runs nothing (a deck runs only its own fit script: it has no
// same-origin access either), scaled down to the card; the frame is a picture, so it takes no focus and
// no clicks. Until the card is on screen, while it loads, and when it cannot be drawn (a locked
// document, an archived notebook) the card shows its type's icon instead.

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { LibraryRow } from '../documentQueries';
import { docTypeLook } from './docTypeLook';
import { DECK_FRAME_WIDTH, DECK_WIDTH, PAPER_WIDTH, useThumbnail, type Thumb } from './thumbnailData';

/** Of an A4 page's 60 px side margin, this much is cut off in the miniature. */
const PAPER_CROP = 36;

/** Whether the element has come near the screen (once true, it stays true). Without an observer: never. */
function useNearScreen(ref: RefObject<HTMLElement | null>): boolean {
    const [near, setNear] = useState(false);
    useEffect(() => {
        const el = ref.current;
        if (!el || near || typeof IntersectionObserver === 'undefined') return undefined;
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) setNear(true);
        }, { rootMargin: '200px' });
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref, near]);
    return near;
}

/**
 * A frame `width` px wide, scaled to fill its box's width; its height reaches the box's bottom. `crop`
 * px of the page's own margin are cut off left, right and at the top, so the content reads a little
 * larger. Sized from the box by hand (a ResizeObserver), so no inline style object is needed.
 */
function ScaledFrame({ html, width, scripts, title, crop = 0 }: { html: string; width: number; scripts: boolean; title: string; crop?: number }) {
    const boxRef = useRef<HTMLDivElement | null>(null);
    const frameRef = useRef<HTMLIFrameElement | null>(null);
    useLayoutEffect(() => {
        const box = boxRef.current;
        const frame = frameRef.current;
        if (!box || !frame) return undefined;
        const fit = () => {
            const scale = box.clientWidth / (width - 2 * crop) || 0;
            frame.style.width = `${width + (scripts ? DECK_FRAME_WIDTH - DECK_WIDTH : 0)}px`;
            frame.style.height = `${scale ? Math.ceil(box.clientHeight / scale) + crop : 0}px`;
            frame.style.transform = `translate(${-crop * scale}px, ${-crop * scale}px) scale(${scale})`;
        };
        fit();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(fit);
        observer.observe(box);
        return () => observer.disconnect();
    }, [width, scripts, crop]);
    return (
        <div ref={boxRef} className="absolute inset-0 overflow-hidden">
            <iframe ref={frameRef} title={title} aria-hidden="true" tabIndex={-1} srcDoc={html}
                sandbox={scripts ? 'allow-scripts' : ''}
                className="pointer-events-none absolute left-0 top-0 origin-top-left border-0" />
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
function Drawn({ thumb, title }: { thumb: Thumb; title: string }) {
    if (thumb.kind === 'sheet') {
        return (
            <span className="absolute inset-x-3 top-3 bottom-0 overflow-hidden rounded-t-[3px] bg-white shadow-[0_1px_3px_rgba(16,24,40,.12)]">
                <MiniSheet thumb={thumb} />
            </span>
        );
    }
    if (thumb.kind === 'deck') {
        return (
            <span className="absolute inset-x-3 top-1/2 aspect-video -translate-y-1/2 overflow-hidden rounded-[3px] bg-white shadow-[0_1px_3px_rgba(16,24,40,.16)]">
                <ScaledFrame html={thumb.html} width={DECK_WIDTH} scripts title={title} />
            </span>
        );
    }
    return (
        <span className="absolute inset-x-[14%] top-3 bottom-0 overflow-hidden rounded-t-[3px] bg-white shadow-[0_1px_3px_rgba(16,24,40,.12)]">
            <ScaledFrame html={thumb.html} width={PAPER_WIDTH} scripts={false} title={title} crop={PAPER_CROP} />
        </span>
    );
}

/** What a miniature is drawn from: a library row, or a project's document or notebook in that shape. */
export type ThumbnailRow = Pick<LibraryRow, 'id' | 'docType' | 'kind' | 'versionId' | 'updatedAt'> & { name: string };

export default function DocThumbnail({ row }: { row: ThumbnailRow }) {
    const ref = useRef<HTMLSpanElement | null>(null);
    const near = useNearScreen(ref);
    const thumb = useThumbnail(row, near);
    const look = docTypeLook(row);
    const Icon = look.icon;
    return (
        <span ref={ref} aria-hidden="true" data-testid={`library-thumb-${row.id}`}
            className="relative block aspect-[4/3] w-full overflow-hidden bg-[var(--ui-bg-subtle)]">
            {thumb.data ? <Drawn thumb={thumb.data} title={row.name} /> : (
                <span className={`absolute inset-0 flex items-center justify-center ${thumb.isFetching ? 'animate-pulse' : ''}`}>
                    <span className={`flex size-14 items-center justify-center rounded-[var(--ui-radius-lg)] ${look.tint}`}>
                        <Icon className={`size-7 ${look.ink}`} strokeWidth={1.75} />
                    </span>
                </span>
            )}
        </span>
    );
}
