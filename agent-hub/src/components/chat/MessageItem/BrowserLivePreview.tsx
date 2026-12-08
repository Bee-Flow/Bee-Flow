import { Globe } from 'lucide-react';
import type { BrowserPreview } from '@/hooks/useChatEngine/types';
import useTranslation from '@/hooks/useTranslation';

/**
 * Live thumbnail of a browse_web tool call, mirroring Tests Studio's agent-mode
 * live view (RunResults.jsx AgentLiveView): a plain <img> swapped on each
 * throttled JPEG frame streamed over the chat's existing SSE connection.
 *
 * Driven by a single `preview` object on the message (msg.browserPreview),
 * decoupled from msg.toolCall so a co-running tool can't hide it.
 */
export default function BrowserLivePreview({ preview }: { preview?: BrowserPreview | null }) {
    const { t } = useTranslation();
    if (!preview) return null;
    const { url, queued, queuePosition, frame, action, ended } = preview;

    // Nothing to show yet and not queued → don't render an empty box.
    if (!frame && !queued) {
        // Session started but first frame hasn't arrived — show a slim loading strip.
        if (ended) return null;
    }

    return (
        <div
            className="mt-1.5 rounded-lg overflow-hidden w-full max-w-[620px] [border:1px_solid_var(--border-subtle)] [background:var(--bg-tertiary)]"
        >
            <div
                className="flex items-center gap-1.5 px-2 py-1 text-[10px] truncate [color:var(--text-tertiary)]! [border-bottom:1px_solid_var(--border-subtle)]"
            >
                <Globe className="w-3 h-3 flex-shrink-0" />
                {/* The address of the page in the picture (it follows each frame); never the task sentence. */}
                <span className="truncate">{url || t('chat.msg.browsing', 'Browsing…')}</span>
                {ended && <span className="ml-auto flex-shrink-0 opacity-70">{t('chat.msg.browse_done', 'done')}</span>}
            </div>

            {frame ? (
                <img
                    src={`data:image/jpeg;base64,${frame}`}
                    alt={t('chat.msg.browser_preview_alt', 'Live browser preview')}
                    className={`w-full h-auto block ${ended ? '[opacity:0.75]' : '[opacity:1]'}`}
                />
            ) : (
                <div className="px-2 py-3 text-[11px] text-[var(--text-secondary)]">
                    {queued
                        ? t(
                            queuePosition ? 'chat.msg.browse_queued_pos' : 'chat.msg.browse_queued',
                            queuePosition
                                ? 'Waiting for an available browser session ({position} ahead)…'
                                : 'Waiting for an available browser session…',
                            { position: queuePosition },
                        )
                        : t('chat.msg.browse_opening', 'Opening the browser…')}
                </div>
            )}

            {!ended && action && frame && (
                <div className="px-2 py-1 text-[10px] truncate [color:var(--text-tertiary)]! [border-top:1px_solid_var(--border-subtle)]">
                    {action}
                </div>
            )}
        </div>
    );
}
