import { useState, useRef, useEffect, useCallback } from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import hljs from 'highlight.js/lib/core';
import { LANG_LABELS } from './markdownRules';

// A block taller than this folds: about twenty-five lines, so an ordinary script shows whole.
const COLLAPSE_HEIGHT = 460; // px

export const CollapsibleCodeBlock = ({ className, children, ...props }: import('./MarkdownRenderer.types').CodeProps) => {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState<boolean>(false);
    const [needsCollapse, setNeedsCollapse] = useState<boolean>(false);
    const [copied, setCopied] = useState<boolean>(false);
    const codeRef = useRef<HTMLPreElement>(null);
    const measuredRef = useRef<boolean>(false);

    // Extract language from className
    const langMatch = /language-([\w-]+)/.exec(className || '');
    const language = langMatch ? langMatch[1] : '';

    // Pretty language labels
    const langLabels = LANG_LABELS;
    const displayLang = langLabels[language.toLowerCase()] || (language ? language.charAt(0).toUpperCase() + language.slice(1) : '');

    // Determine if this is a short snippet (1-2 lines, no explicit language)
    const codeText = String(children).replace(/\n$/, '');
    const lineCount = codeText.split('\n').length;
    const isCompact = lineCount <= 2 && !language;

    // Only measure once after initial render to prevent flicker
    useEffect(() => {
        if (!measuredRef.current && codeRef.current && codeRef.current.scrollHeight > COLLAPSE_HEIGHT + 40) {
            setNeedsCollapse(true);
            measuredRef.current = true;
        }
    }, []);

    // Re-measure when content changes significantly (from streaming), but debounced
    useEffect(() => {
        if (measuredRef.current) return;
        const timer = setTimeout(() => {
            if (codeRef.current && codeRef.current.scrollHeight > COLLAPSE_HEIGHT + 40) {
                setNeedsCollapse(true);
                measuredRef.current = true;
            }
        }, 500);
        return () => clearTimeout(timer);
    }, [children]);

    const handleCopy = useCallback(() => {
        navigator.clipboard.writeText(codeText).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        });
    }, [codeText]);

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

    // Compact rendering for small snippets (no header) — keep as simple inline-style
    if (isCompact) {
        return (
            <code
                className="inline-code"
                style={{ display: 'inline' }}
            >
                {codeText}
            </code>
        );
    }

    return (
        <div className="code-surface">
            {/* Header bar: the language, and Copy by name */}
            <div className="code-surface-head">
                <span>{displayLang || t('chat.code.label', 'Code')}</span>
                <button type="button" onClick={handleCopy} className="code-surface-copy" data-copied={copied ? 'true' : undefined}>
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
            </div>

            {/* Code content */}
            <div className="[position:relative]">
                <pre ref={codeRef} className="hljs code-surface-pre" style={{ maxHeight: needsCollapse && !expanded ? `${COLLAPSE_HEIGHT}px` : 'none' }}>
                    {highlightedHtml ? (
                        <code className={className} dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
                    ) : (
                        <code className={className} {...props}>{children}</code>
                    )}
                </pre>
                {needsCollapse && !expanded && <div className="code-surface-fade" />}
            </div>
            {needsCollapse && (
                <button type="button" onClick={() => setExpanded((e: boolean) => !e)} className="code-surface-more">
                    {expanded ? t('chat.code.show_less', 'Show less') : t('chat.code.show_more', 'Show more')}
                </button>
            )}
        </div>
    );
};
