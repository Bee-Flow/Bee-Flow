import { useState, useRef, useEffect, useLayoutEffect, useContext, useId } from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import hljs from 'highlight.js/lib/core';
import { LANG_LABELS } from './markdownRules';
import { StreamingContext } from './CodeRenderer';
import { codeFold, codeLineCount, type CodeFoldState } from './codeFold';

type Translate = ReturnType<typeof useTranslation>['t'];

// Below this many lines the header shows only the language.
const COUNT_FROM_LINES = 10;
// How close to the bottom of the streaming window still counts as following it.
const FOLLOW_SLACK_PX = 24;
// The code scrolls (sideways for long lines, down in a folded window), and a
// scrollable region must be reachable from the keyboard (axe
// scrollable-region-focusable), so it is a tab stop although it is no control.
const SCROLL_REGION_TAB_STOP = 0;

/**
 * The scroll position of the code window. While the answer streams, a long
 * block's window follows its newest line, until the reader scrolls up inside
 * it; once complete, the folded block opens at its first line. Both before
 * paint, so the window never shows the wrong end.
 */
function useCodeWindow(fold: CodeFoldState, codeText: string) {
    const preRef = useRef<HTMLPreElement>(null);
    const followRef = useRef<boolean>(true);

    useLayoutEffect(() => {
        const el = preRef.current;
        if (!el) return;
        if (fold === 'streaming-tail') {
            if (followRef.current) el.scrollTop = el.scrollHeight;
        } else if (fold === 'folded') {
            el.scrollTop = 0;
            followRef.current = true;
        }
    }, [fold, codeText]);

    const onScroll = () => {
        const el = preRef.current;
        if (!el || fold !== 'streaming-tail') return;
        followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_SLACK_PX;
    };

    return { preRef, onScroll };
}

/** Copy, by name. While the code is still being written there is nothing whole to copy yet. */
function CopyButton({ codeText, live, t }: { codeText: string; live: boolean; t: Translate }) {
    const [copied, setCopied] = useState<boolean>(false);
    const handleCopy = () => {
        if (live) return;
        navigator.clipboard.writeText(codeText).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        });
    };
    return (
        <button
            type="button"
            onClick={handleCopy}
            className="code-surface-copy"
            data-copied={copied ? 'true' : undefined}
            aria-disabled={live ? 'true' : undefined}
            title={live ? t('chat.code.copy_when_complete', 'Copy is available when the code is complete') : undefined}
        >
            {copied ? (
                <>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                        <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {t('common.copied_short', 'Copied')}
                </>
            ) : (
                <>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                    </svg>
                    {t('common.copy', 'Copy')}
                </>
            )}
        </button>
    );
}

/** The header's text: the language, the live line count while a long block is written, the length once done. */
function headLabel({ t, fold, live, languageName, lineCount }: { t: Translate; fold: CodeFoldState; live: boolean; languageName: string; lineCount: number }): string {
    if (fold === 'streaming-tail') return t('chat.code.writing_lines', 'Writing… {count} lines', { count: lineCount });
    if (!live && lineCount >= COUNT_FROM_LINES) return t('chat.code.language_lines', '{language} · {count} lines', { language: languageName, count: lineCount });
    return languageName;
}

/** The scrollable code's accessible name. A block without a language has at least three lines (shorter is a chip). */
function regionLabel(t: Translate, displayLang: string, lineCount: number): string {
    if (!displayLang) return t('chat.code.region_label_plain', 'Code, {count} lines', { count: lineCount });
    return lineCount === 1
        ? t('chat.code.region_label_one', '{language} code, 1 line', { language: displayLang })
        : t('chat.code.region_label', '{language} code, {count} lines', { language: displayLang, count: lineCount });
}

function useHighlightedHtml(codeText: string, language: string): string | null {
    // Use a local state for highlighting to allow debouncing during streaming
    const [highlightedHtml, setHighlightedHtml] = useState<string | null>(null);
    const lastHighlightText = useRef<string>('');

    useEffect(() => {
        // Skip highlighting if text hasn't changed
        if (codeText === lastHighlightText.current) return;

        // If it's a very short snippet or we are in a high-frequency update state,
        // we might want to delay the expensive highlighting.
        const debounceMs = codeText.length > 1000 ? 300 : 150;

        const timer = setTimeout(() => {
            try {
                let html = '';
                if (language && hljs.getLanguage(language)) {
                    html = hljs.highlight(codeText, { language }).value;
                } else {
                    html = hljs.highlightAuto(codeText).value;
                }
                setHighlightedHtml(html);
                lastHighlightText.current = codeText;
            } catch (err) {
                console.error('Highlight error:', err);
                setHighlightedHtml(null);
            }
        }, debounceMs);

        return () => clearTimeout(timer);
    }, [codeText, language]);
    return highlightedHtml;
}

/**
 * A fenced code block: the language, Copy, and a fold decided from the line
 * count (codeFold.ts). While the answer streams, a long block is a fixed window
 * that follows its newest line, so the page does not grow with the code; once
 * the answer is complete it shows its first lines and "Show all N lines". The
 * reader's own choice to expand always wins.
 */
export const CollapsibleCodeBlock = ({ className, children, ...props }: import('./MarkdownRenderer.types').CodeProps) => {
    const { t } = useTranslation();
    const live = useContext(StreamingContext);
    const [userExpanded, setUserExpanded] = useState<boolean>(false);
    const headRef = useRef<HTMLDivElement>(null);
    const preId = useId();

    // Extract language from className
    const langMatch = /language-([\w-]+)/.exec(className || '');
    const language = langMatch ? langMatch[1] : '';
    const displayLang = LANG_LABELS[language.toLowerCase()] || (language ? language.charAt(0).toUpperCase() + language.slice(1) : '');
    const languageName = displayLang || t('chat.code.label', 'Code');

    const codeText = String(children).replace(/\n$/, '');
    const lineCount = codeLineCount(codeText);
    const fold = codeFold({ lines: lineCount, live, userExpanded });
    const windowed = fold === 'streaming-tail' || fold === 'folded';
    const { preRef, onScroll } = useCodeWindow(fold, codeText);
    const highlightedHtml = useHighlightedHtml(codeText, language);

    const toggle = () => {
        // Folding a long block back up would leave the reader far below it.
        if (userExpanded) headRef.current?.scrollIntoView?.({ block: 'nearest' });
        setUserExpanded(!userExpanded);
    };

    // A short snippet (1-2 lines, no explicit language) is a compact chip.
    if (lineCount <= 2 && !language) {
        return (
            <code className="inline-code" style={{ display: 'inline' }}>
                {codeText}
            </code>
        );
    }

    return (
        <div className="code-surface" data-fold={fold}>
            <div className="code-surface-head" ref={headRef}>
                <span>{headLabel({ t, fold, live, languageName, lineCount })}</span>
                <CopyButton codeText={codeText} live={live} t={t} />
            </div>

            {/* The fold height is a CSS rule on data-fold, so the block has its
                final shape in its first paint. The region is focusable so the
                keyboard can scroll it; no aria-live, or every token is read out. */}
            <div className="[position:relative]">
                <pre
                    ref={preRef}
                    id={preId}
                    className="hljs code-surface-pre"
                    tabIndex={SCROLL_REGION_TAB_STOP}
                    role="region"
                    aria-label={regionLabel(t, displayLang, lineCount)}
                    onScroll={onScroll}
                >
                    {highlightedHtml ? (
                        <code className={className} dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
                    ) : (
                        <code className={className} {...props}>{children}</code>
                    )}
                </pre>
                {fold === 'folded' && <div className="code-surface-fade" />}
            </div>
            {fold !== 'growing' && (
                <button type="button" onClick={toggle} className="code-surface-more" aria-expanded={!windowed} aria-controls={preId}>
                    {windowed ? t('chat.code.show_all_lines', 'Show all {count} lines', { count: lineCount }) : t('chat.code.show_less', 'Show less')}
                </button>
            )}
        </div>
    );
};
