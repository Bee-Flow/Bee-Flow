/**
 * A link in a chat answer. When it opens one of the answer's web sources and reads as a citation after a claim
 * (./answerSources.ts isCitationLink), it is drawn as a small chip with the site's name, so the reader sees per claim
 * where it comes from. The chip stays a real link that opens the page in a new tab; on hover and on keyboard focus it
 * shows a preview of the source (its kept picture, title, site, date and snippet) without moving the text. Every
 * other link is the ordinary link it always was.
 */
import { Suspense, useContext, useEffect, useId, useRef, useState } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING } from '@/ui/cx';
import { preloadableLazy } from '@/utils/lazyWithReload';
import { AnswerSourcesContext, chipLabel, citedSource } from './answerSources';
import type { WebSearchSource } from './webResultsModel';

/**
 * The preview loads on first use (fetched as the pointer arrives, so it is there when the hover delay ends): every
 * page that renders markdown has this link renderer, and most never show a source chip.
 */
const SourcePreview = preloadableLazy(() => import('./SourcePreview'));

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

const HOVER_DELAY_MS = 300;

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
            onPointerEnter={() => { void SourcePreview.preload(); show(HOVER_DELAY_MS); }}
            onPointerLeave={hide}
            onFocus={(e) => { if (keyboardFocus(e.target)) { void SourcePreview.preload(); show(0); } }}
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
            {open && <Suspense fallback={null}><SourcePreview id={previewId} source={source} /></Suspense>}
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
    const position = (node as Position | undefined)?.position;
    const source = citedSource(sources, { text: textOf(children), href, markdown, start: position?.start?.offset, end: position?.end?.offset });
    if (source && href) return <SourceChip source={source} href={href} />;
    return (
        <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
            {children}
        </a>
    );
}
