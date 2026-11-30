import { ImageOff } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

type Window = 'hour' | 'day' | 'week' | 'month';
interface LimitReached { window: Window; limit: number; resetAt: string | null }

const WINDOW_LINES: Record<Window, { key: string; en: string }> = {
    hour: { key: 'image_gen.limit_hour', en: 'Your organisation allows {limit} images per hour.' },
    day: { key: 'image_gen.limit_day', en: 'Your organisation allows {limit} images per 24 hours.' },
    week: { key: 'image_gen.limit_week', en: 'Your organisation allows {limit} images per 7 days.' },
    month: { key: 'image_gen.limit_month', en: 'Your organisation allows {limit} images per 30 days.' },
};

const isWindow = (v: unknown): v is Window => v === 'hour' || v === 'day' || v === 'week' || v === 'month';

/** The used-up limit a generate_image call answered this turn (server/core/tools/imageGenTool.js), or null. */
function imageLimitOf(toolResults: unknown): LimitReached | null {
    if (!Array.isArray(toolResults)) return null;
    for (const entry of toolResults as Array<{ name?: unknown; result?: unknown }>) {
        if (entry?.name !== 'generate_image' || !entry.result || typeof entry.result !== 'object') continue;
        const reached = (entry.result as { limitReached?: { window?: unknown; limit?: unknown; resetAt?: unknown } }).limitReached;
        if (reached && isWindow(reached.window) && typeof reached.limit === 'number') {
            return { window: reached.window, limit: reached.limit, resetAt: typeof reached.resetAt === 'string' ? reached.resetAt : null };
        }
    }
    return null;
}

/** "14:20" today, otherwise the day and the time, in the reader's own format. */
function whenText(iso: string, locale: string | undefined): string | null {
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return null;
    const sameDay = at.toDateString() === new Date().toDateString();
    return sameDay
        ? at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
        : at.toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

/**
 * The card under an answer when the member asked for an image with their
 * image limit used up: when they can make images again, and what their
 * organisation allows. In their own language; the AI only says one sentence.
 */
export default function ImageLimitCard({ toolResults }: { toolResults?: unknown }) {
    const { t, resolvedLocale } = useTranslation();
    const reached = imageLimitOf(toolResults);
    if (!reached) return null;
    const when = reached.resetAt ? whenText(reached.resetAt, resolvedLocale) : null;
    const line = WINDOW_LINES[reached.window];
    return (
        <div role="status" className="mt-3 max-w-md flex items-start gap-3 p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
            <ImageOff className="w-4 h-4 mt-0.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
            <div className="min-w-0 text-sm">
                <p className="font-medium text-[var(--text-primary)]">{t('image_gen.limit_title', 'No images left for now')}</p>
                <p className="text-[var(--text-secondary)]">
                    {when
                        ? t('image_gen.limit_until', 'You can create images again from {time}.', { time: when })
                        : t('image_gen.limit_later', 'You can create images again later.')}
                </p>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">{t(line.key, line.en, { limit: reached.limit })}</p>
            </div>
        </div>
    );
}
