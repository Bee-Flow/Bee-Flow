/**
 * A link in a chat answer. When it opens one of the answer's web sources and reads as a citation after a claim
 * (./answerSources.ts isCitationLink), it is drawn as a small chip with the site's name, so the reader sees per claim
 * where it comes from. The chip stays a real link that opens the page in a new tab; on hover and on keyboard focus it
 * shows a preview of the source (its kept picture, title, site, date and snippet) without moving the text. Every
 * other link is the ordinary link it always was.
 */
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { AnswerSourcesContext, chipLabel, isCitationLink, sourceForHref } from './answerSources';
import { useOwnPictureSrc } from './WebResultsPhotos';
import { SiteMark } from './WebSourceList';
import type { WebSearchSource } from './webResultsModel';
import { snippetOf } from './webSourceFacts';

type Position = { position?: { start?: { offset?: number }; end?: { offset?: number } } };

/** The words of a link, however the markdown nested them. */
function textOf(children: ReactNode): string {
    if (typeof children === 'string' || typeof children === 'number') return String(children);
    if (Array.isArray(children)) return children.map(textOf).join('');
    if (children && typeof children === 'object' && 'props' in children) {
        return textOf((children.props as { children?: ReactNode }).children);
    }
    return '';
}

/** Room kept between a preview and the window's edge. */
const EDGE = 8;
const HOVER_DELAY_MS = 300;
/** Space between the chip and its preview, in pixels (the mt-1 below). */
const GAP = 4;

/** Only keyboard focus opens the preview: a click that focuses the link has just opened the page itself. */
function keyboardFocus(target: EventTarget): boolean {
    if (!(target instanceof Element)) return true;
    try {
        return target.matches(':focus-visible');
    } catch {
        return true;
    }
}

function usePreview() {
    const [open, setOpen] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const stopTimer = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    };
    const show = (delay: number) => {
        stopTimer();
        if (delay) timer.current = setTimeout(() => setOpen(true), delay);
        else setOpen(true);
    };
    const hide = () => {
        stopTimer();
        setOpen(false);
    };
    useEffect(() => stopTimer, []);
    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [open]);
    return { open, show, hide };
}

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
function SourcePreview({ id, source }: { id: string; source: WebSearchSource }) {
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

/**
 * The chip: the site's name in a thin border, a little smaller than the text around it so the line keeps its height.
 * Chips that follow each other keep a small gap, so several citations read as a group.
 */
function SourceChip({ source, href }: { source: WebSearchSource; href: string }) {
    const { t } = useTranslation();
    const hint = useId();
    const previewId = useId();
    const { open, show, hide } = usePreview();
    const label = chipLabel(source);
    return (
        <span data-source-chip=""
            className="not-prose relative inline-block align-baseline [[data-source-chip]+&]:ml-1"
            onPointerEnter={() => show(HOVER_DELAY_MS)}
            onPointerLeave={hide}
            onFocus={(e) => { if (keyboardFocus(e.target)) show(0); }}
            onBlur={hide}>
            <a href={href} target="_blank" rel="noopener noreferrer"
                aria-label={source.title && source.title !== label ? `${source.title} (${label})` : label}
                aria-describedby={hint}
                className={cx(
                    'inline-flex max-w-[14rem] items-center rounded-full border border-[var(--ui-border)] px-1.5 align-baseline text-[0.75em] font-medium leading-[1.35] text-[var(--ui-text-muted)] no-underline',
                    'hover:border-[var(--ui-border-strong)] hover:text-[var(--ui-text)]',
                    FOCUS_RING,
                )}>
                <span className="truncate">{label}</span>
            </a>
            <span id={hint} hidden>{t('chat_web_results.opens_new_tab', '(opens in a new tab)')}</span>
            {open && <SourcePreview id={previewId} source={source} />}
        </span>
    );
}

/**
 * The link renderer's last case (../../renderers/MarkdownRenderer.tsx): a citation of one of the answer's sources as
 * a chip, anything else as an ordinary link that opens in a new tab. `markdown`: the text the link was read from, where
 * the link's node says it stands.
 */
export function AnswerLink({ href, node, markdown, children, ...props }: ComponentPropsWithoutRef<'a'> & { node?: unknown; markdown?: string }) {
    const sources = useContext(AnswerSourcesContext);
    const source = sourceForHref(sources, href);
    if (source && href) {
        const position = (node as Position | undefined)?.position;
        const cited = isCitationLink({ text: textOf(children), href, source, markdown, start: position?.start?.offset, end: position?.end?.offset });
        if (cited) return <SourceChip source={source} href={href} />;
    }
    return (
        <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
            {children}
        </a>
    );
}
