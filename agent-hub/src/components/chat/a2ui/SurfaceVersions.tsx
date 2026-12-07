/**
 * A surface's versions in the chat (./conversation.ts):
 *
 *   LiveSurface   the newest version, under the latest answer that changed it, interactive; with more than one
 *                 version a quiet "Version 2 of 3 ‹ ›" pages through the earlier ones in place, read-only
 *   SurfaceStub   one line under every earlier answer that touched it: its title, a link down to the live card, and
 *                 "Show this version" for the card as that answer left it (read-only)
 */
import { useState } from 'react';
import { ArrowDown, ChevronLeft, ChevronRight, LayoutTemplate } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';
import type { A2uiReply } from './actions';
import A2uiSurfaceView from './A2uiSurface';
import { updatesOf, versionsOf, type A2uiConversation, type A2uiPlace } from './conversation';
import { editsKeyOf } from './liveEdits';
import { surfaceTitleOf } from './surfaceTitle';

/** How long the live card stays outlined after a jump to it. */
const FLASH_MS = 1600;

const LINK = cx(
    TEXT_XS,
    'inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] underline-offset-2',
    'hover:text-[var(--ui-text)] hover:underline',
    FOCUS_RING,
);

function VersionSwitcher({ index, count, onShow }: { index: number; count: number; onShow: (index: number) => void }) {
    const { t } = useTranslation();
    const earlier = index < count - 1;
    return (
        <div
            role="group"
            aria-label={t('chat_a2ui.versions', 'Versions')}
            data-testid="a2ui-versions"
            className={cx(TEXT_XS, 'mt-3 flex min-w-0 flex-wrap items-center justify-end gap-1 text-[var(--ui-text-muted)]')}
        >
            {earlier && <span className="mr-1">{t('chat_a2ui.earlier_version', 'Earlier version, read only')}</span>}
            <IconButton icon={ChevronLeft} size="sm" label={t('chat_a2ui.previous_version', 'Previous version')} disabled={index === 0} onClick={() => onShow(index - 1)} />
            <span aria-live="polite" className="tabular-nums">
                {t('chat_a2ui.version_of', 'Version {current} of {total}', { current: index + 1, total: count })}
            </span>
            <IconButton icon={ChevronRight} size="sm" label={t('chat_a2ui.next_version', 'Next version')} disabled={!earlier} onClick={() => onShow(index + 1)} />
        </div>
    );
}

export function LiveSurface({ conv, surfaceId, onReply, busy }: {
    conv: A2uiConversation;
    surfaceId: string;
    onReply: ((reply: A2uiReply) => void) | null;
    busy: boolean;
}) {
    const versions = versionsOf(conv, surfaceId);
    // null: the newest version, live. An index: an earlier one, read-only.
    const [viewing, setViewing] = useState<number | null>(null);
    const surface = conv.state.surfaces[surfaceId];
    if (!surface) return null;
    const newest = versions.length - 1;
    const earlier = viewing !== null && viewing < newest ? versions[viewing] : null;
    const footer = versions.length > 1
        ? <VersionSwitcher index={earlier ? (viewing as number) : newest} count={versions.length} onShow={i => setViewing(i >= newest ? null : i)} />
        : null;
    if (earlier) {
        return <A2uiSurfaceView key={`v${viewing}`} surface={earlier.surface} updates={earlier.updates} readOnly footer={footer} />;
    }
    return (
        <A2uiSurfaceView
            key="live"
            surface={surface}
            updates={updatesOf(conv, surfaceId)}
            onReply={onReply}
            busy={busy}
            editsKey={editsKeyOf(conv.creators[surfaceId] ?? '', surfaceId)}
            live
            footer={footer}
        />
    );
}

/** Scroll to the live card of a surface and outline it for a moment. */
function jumpToLive(surfaceId: string) {
    const card = Array.from(document.querySelectorAll<HTMLElement>('[data-a2ui-live]'))
        .find(el => el.getAttribute('data-a2ui-live') === surfaceId);
    if (!card) return;
    card.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    card.focus({ preventScroll: true });
    card.dataset.flash = 'true';
    window.setTimeout(() => { delete card.dataset.flash; }, FLASH_MS);
}

export function SurfaceStub({ place }: { place: A2uiPlace }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const { version } = place;
    const title = (version && surfaceTitleOf(version.surface)) || t('chat_a2ui.untitled', 'Card');
    return (
        <div
            data-testid="a2ui-stub"
            data-surface-id={place.surfaceId}
            className="not-prose my-2 flex min-w-0 flex-col rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] px-3 py-2"
        >
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className={cx(TEXT_SM, 'flex min-w-0 flex-1 items-center gap-1.5 font-medium text-[var(--ui-text)]')}>
                    <LayoutTemplate aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ui-text-muted)]" />
                    <span className="min-w-0 truncate">{title}</span>
                </span>
                {place.exists
                    ? (
                        <button type="button" className={LINK} onClick={() => jumpToLive(place.surfaceId)}>
                            {t('chat_a2ui.updated_later', 'Updated in a later answer')}
                            <ArrowDown aria-hidden="true" className="size-3" />
                        </button>
                    )
                    : <span className={cx(TEXT_XS, 'text-[var(--ui-text-muted)]')}>{t('chat_a2ui.removed_later', 'Removed in a later answer')}</span>}
                {version && (
                    <button type="button" aria-expanded={open} className={LINK} onClick={() => setOpen(o => !o)}>
                        {open ? t('chat_a2ui.hide_version', 'Hide this version') : t('chat_a2ui.show_version', 'Show this version')}
                    </button>
                )}
            </div>
            {open && version && <A2uiSurfaceView surface={version.surface} updates={version.updates} readOnly />}
        </div>
    );
}
