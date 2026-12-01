import React from 'react';
import { Globe, ArrowRight } from 'lucide-react';

/**
 * Renders a clickable card for a webpage link inside chat messages: the
 * Apps' /app/apps/webpages/:id, and the older /app/toolbox/webpages/:id, /app/webpages/:id and
 * /app/studio/webpages/:id the tools minted (they forward here).
 * Replaces the plain anchor that would otherwise be emitted by MarkdownRenderer.
 *
 * Click behaviour: dispatch a cancellable `beeflow:open-webpage-side` event
 * so AgentHub can open the webpage in its right-hand panel without losing
 * chat context. If no listener handles it (e.g. card rendered outside the
 * chat shell), fall back to plain in-app navigation.
 */
function extractWebpageId(href?: string | null): string | null {
    if (typeof href !== 'string') return null;
    const m = href.match(/\/app\/(?:studio\/|toolbox\/|apps\/)?webpages\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : null;
}

interface WebpageLinkCardProps {
    href?: string | null;
    label?: string | null;
}

export default function WebpageLinkCard({ href, label }: WebpageLinkCardProps) {
    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        const id = extractWebpageId(href);
        if (id) {
            const evt = new CustomEvent('beeflow:open-webpage-side', {
                detail: { id, href },
                cancelable: true,
            });
            const wasHandled = !window.dispatchEvent(evt);
            // Listener calls preventDefault() to claim the event. If nothing
            // handled it (e.g. user is on a non-chat page), fall back to nav.
            if (wasHandled) return;
        }
        // The page's own view in the Toolbox, whatever shape the link had.
        const target = id ? `/app/apps/webpages/${id}` : (href || '/app/apps/webpages');
        window.history.pushState({ page: 'webpages' }, '', target);
        window.dispatchEvent(new PopStateEvent('popstate', { state: { page: 'webpages' } }));
    };

    return (
        <button
            onClick={handleClick}
            className="inline-flex items-center gap-2 my-1 px-3 py-2 rounded-xl border text-left transition-all hover:shadow-md [background:var(--bg-secondary)] [border-color:var(--border-subtle)] [color:var(--text-primary)]! max-w-[320px]"
        >
            <div
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 [background:var(--brand-gradient,var(--accent-primary))]"
            >
                <Globe size={14} color="white" />
            </div>
            <span className="flex-1 text-sm font-medium truncate">{label || 'Open webpage'}</span>
            <ArrowRight size={13} className="[color:var(--text-tertiary)] [flex-shrink:0]" />
        </button>
    );
}
