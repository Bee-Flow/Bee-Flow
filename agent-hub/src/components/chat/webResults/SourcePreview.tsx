/**
 * The preview of a source chip (./SourceChip.tsx): the source's kept picture, title, site, date and snippet, floating
 * under the chip. Its own chunk, loaded when a chip is first pointed at or focused.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { chipLabel } from './answerSources';
import { useOwnPictureSrc } from './WebResultsPhotos';
import { SiteMark } from './WebSourceList';
import type { WebSearchSource } from './webResultsModel';
import { snippetOf } from './webSourceFacts';

/** Room kept between a preview and the window's edge. */
const EDGE = 8;
/** Space between the chip and its preview, in pixels (the mt-1 below). */
const GAP = 4;

function PreviewPicture({ url }: { url: string }) {
    const src = useOwnPictureSrc();
    const [broken, setBroken] = useState(false);
    if (broken) return null;
    return (
        <img src={src(url)} alt="" loading="lazy" onError={() => setBroken(true)}
            className="mb-2 block h-28 w-full rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] object-cover" />
    );
}

/**
 * The preview under the chip (above it when there is no room below), slid back inside the window on a narrow screen.
 * It floats over the text and takes no pointer, so it never moves a word and the chip underneath stays the link.
 */
export default function SourcePreview({ id, source }: { id: string; source: WebSearchSource }) {
    const { day } = useLocaleFormat();
    const ref = useRef<HTMLSpanElement | null>(null);
    // Measured before paint and moved by translate only, so the preview never shows cut off and never shifts the text.
    useLayoutEffect(() => {
        const box = ref.current;
        if (!box) return;
        const rect = box.getBoundingClientRect();
        const chip = box.parentElement?.getBoundingClientRect();
        const dx = rect.left < EDGE ? EDGE - rect.left : Math.min(0, window.innerWidth - EDGE - rect.right);
        const flip = !!chip && rect.bottom > window.innerHeight - EDGE && chip.top - rect.height - GAP > EDGE;
        const dy = flip && chip ? -(rect.height + chip.height + 2 * GAP) : 0;
        box.style.translate = dx || dy ? `${dx}px ${dy}px` : '';
    }, []);
    const when = source.date ? day(source.date) : source.dateText ?? '';
    const snippet = snippetOf(source);
    return (
        <span id={id} ref={ref} role="tooltip"
            className="pointer-events-none absolute left-0 top-full z-50 mt-1 block w-72 max-w-[calc(100vw-1rem)] whitespace-normal rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3 text-left font-normal text-[var(--ui-text)] shadow-[var(--ui-shadow-float)]">
            {source.image && <PreviewPicture url={source.image.url} />}
            <span className={cx('block font-medium line-clamp-2 break-words', TEXT_SM)}>{source.title}</span>
            <span className={cx('mt-1 flex min-w-0 items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_XS)}>
                <SiteMark host={source.host} icon={source.icon} />
                <span className="min-w-0 truncate">{[chipLabel(source), when].filter(Boolean).join(' · ')}</span>
            </span>
            {snippet && <span className={cx('mt-1 block line-clamp-3 break-words text-[var(--ui-text-muted)]', TEXT_SM)}>{snippet}</span>}
        </span>
    );
}
