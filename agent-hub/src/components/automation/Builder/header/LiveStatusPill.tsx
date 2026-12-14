import useTranslation from '@/hooks/useTranslation';
import type { LiveState } from './liveState';

/** The pill's tooltip: both versions by name first (when one is live and another is being edited), then the count line. */
function pillTitle(live: LiveState, pendingText: string | undefined, t: ReturnType<typeof useTranslation>['t']): string | undefined {
    if (!pendingText || live.kind !== 'live' || live.liveVersion == null || live.workingVersion == null) return pendingText;
    const both = t('automations.header.live_and_editing', 'v{live} is live. You are editing v{version}.', { live: live.liveVersion, version: live.workingVersion });
    return `${both}\n${pendingText}`;
}

export default function LiveStatusPill({ live }: { live: LiveState }) {
    const { t } = useTranslation();
    let label: string;
    if (live.kind === 'never') label = t('automations.header.status_never_live', 'Draft · never live');
    else if (live.kind === 'live') {
        label = live.liveVersion != null
            ? t('automations.header.status_live_version', 'Live · v{version}', { version: live.liveVersion })
            : t('automations.header.status_live', 'Live');
    } else label = t('automations.header.status_paused', 'Paused');

    const tone = live.kind === 'live'
        ? 'text-[var(--success-ink)] font-medium'
        : 'text-[var(--text-secondary)]';
    const dot = live.kind === 'never'
        ? 'border-[1.5px] border-[var(--text-tertiary)]'
        : (live.kind === 'live' ? 'bg-[var(--success)]' : 'bg-[var(--text-tertiary)]');

    const pending = live.kind !== 'never' && live.pendingChanges > 0;
    const pendingText = !pending ? undefined : (live.pendingChanges === 1
        ? t('automations.header.editing_pending_one', 'editing v{version} · 1 change not live yet', { version: live.workingVersion ?? '' })
        : t('automations.header.editing_pending_other', 'editing v{version} · {n} changes not live yet', { version: live.workingVersion ?? '', n: live.pendingChanges }));
    const title = pillTitle(live, pendingText, t);
    return (
        <>
            <span
                data-testid="live-status"
                data-kind={live.kind}
                title={title}
                className={`inline-flex items-center gap-[5px] text-[11px] whitespace-nowrap flex-shrink-0 ${tone}`}
            >
                <span aria-hidden="true" className={`w-[7px] h-[7px] rounded-full box-border ${dot}`} />
                <span className="@max-[92px]/identity:sr-only">{label}</span>
            </span>
            {pending && (
                <>
                    <span data-testid="live-pending" title={title}
                        className="hidden @min-[440px]/identity:inline text-[11px] text-[var(--text-secondary)] truncate">
                        {pendingText}
                    </span>
                    <span title={title} data-testid="live-working"
                        className="hidden @min-[160px]/identity:@max-[440px]/identity:inline whitespace-nowrap text-[11px] text-[var(--text-secondary)]">
                        {t('automations.header.editing_short', 'Editing v{version}', { version: live.workingVersion ?? '' })}
                    </span>
                </>
            )}
        </>
    );
}
