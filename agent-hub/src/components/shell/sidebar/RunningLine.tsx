import { Loader2 } from 'lucide-react';
import RailTooltip from './RailTooltip';

type Translate = (key: string, fallback?: string, vars?: Record<string, string | number>) => string;

/**
 * The event the running line sends: the notifications drawer opens on its
 * "Running" group. A listener that handles it calls `preventDefault()`; when
 * nobody does, the line opens Cowork instead, where the running work is.
 */
export const OPEN_NOTIFICATIONS_EVENT = 'beeflow:open-notifications';

export interface OpenNotificationsDetail { group: 'waiting' | 'running' | 'updates' }

/** Ask the notifications drawer to open on a group; true when something took it. */
export function requestNotifications(group: OpenNotificationsDetail['group']): boolean {
    const event = new CustomEvent<OpenNotificationsDetail>(OPEN_NOTIFICATIONS_EVENT, { detail: { group }, cancelable: true });
    return !window.dispatchEvent(event);
}

/**
 * "2 running" above the account (proposal 3.1): only while something runs for
 * this person (a Cowork run, a transcription, a document being made).
 */
export default function RunningLine({ t, count, isOpen, onFallback }: { t: Translate; count: number; isOpen: boolean; onFallback: () => void }) {
    if (count <= 0) return null;
    const label = t('shell.running', '{count} running', { count });
    const open = () => { if (!requestNotifications('running')) onFallback(); };
    if (!isOpen) {
        return (
            <div className="flex justify-center py-1 flex-shrink-0">
                <button type="button" onClick={open} aria-label={label} className="group relative grid place-items-center w-10 h-10 rounded-[var(--ui-radius-md)] text-[var(--ui-accent-ink)] hover:bg-[var(--ui-bg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]" data-testid="sidebar-running">
                    <Loader2 className="w-5 h-5 motion-safe:animate-spin" aria-hidden="true" />
                    <RailTooltip label={label} />
                </button>
            </div>
        );
    }
    return (
        <div className="px-2 pt-1 flex-shrink-0">
            <button
                type="button"
                onClick={open}
                className="w-full flex items-center gap-2.5 h-9 px-3 rounded-[var(--ui-radius-md)] bg-[var(--ui-accent-soft)] text-[length:var(--ui-text-sm)] font-medium text-[var(--ui-accent-ink)] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]"
                data-testid="sidebar-running"
            >
                <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />
                {label}
            </button>
        </div>
    );
}
