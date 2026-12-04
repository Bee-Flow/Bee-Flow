// The building blocks the Access screens share: the save status next to a
// heading, a titled group of capabilities in one bordered list, and the row of
// one capability (icon, name, a line under it, and a toggle or a lock).

import { AlertTriangle, Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { SettingsList } from '@/components/shared/SettingsList';
import { CHIP } from '@/components/shared/adminUi';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { availabilityReasonText } from '@/utils/integrationAvailability';
import { byCategory, integrationCategoryLabel, type AccessCapability, type AccessKindSection } from './accessTypes';

/** "Saved" or the error of the last save, quiet and inline. */
export function AccessStatus({ message }: { message: { type: string; text: string } | null }) {
    if (!message) return null;
    const ok = message.type === 'ok';
    return (
        <span className={cx('inline-flex shrink-0 items-center gap-1.5', TEXT_SM, ok ? 'text-[var(--ui-success)]' : 'text-[var(--ui-danger)]')}>
            {ok ? <Check className="size-4" aria-hidden="true" /> : <AlertTriangle className="size-4" aria-hidden="true" />}
            {message.text}
        </span>
    );
}

/**
 * A quiet group label with the kind's icon and label (and a count), then its rows in one
 * list. `listed={false}`: the children bring their own lists (integrations, one
 * list per category).
 */
export function CapabilityGroup({ section, count, dimmed = false, listed = true, children }: { section: AccessKindSection; count?: number; dimmed?: boolean; listed?: boolean; children: ReactNode }) {
    const { t } = useTranslation();
    const Icon = section.icon;
    return (
        <div className={`flex flex-col gap-2 ${dimmed ? 'opacity-60' : ''}`}>
            <p className={cx('m-0 flex items-center gap-1.5 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
                <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
                {t(section.labelKey, section.label)}
                {count != null ? <span className="font-normal">({count})</span> : null}
            </p>
            {listed ? <SettingsList>{children}</SettingsList> : children}
        </div>
    );
}

/**
 * Integration rows under a sub-heading per category: the provider for Google
 * Workspace and Microsoft 365, so their two "Calendar" and "Contacts" rows are
 * told apart by more than their icon. `caps` comes sorted by category.
 */
export function CategorisedRows({ caps, renderRow }: { caps: readonly AccessCapability[]; renderRow: (cap: AccessCapability) => ReactNode }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-3">
            {byCategory(caps).map(run => (
                <div key={run.category || '-'} className="flex flex-col gap-1.5" role="group" aria-label={run.category ? integrationCategoryLabel(t, run.category) : undefined}>
                    {run.category ? <p className={cx('m-0 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{integrationCategoryLabel(t, run.category)}</p> : null}
                    <SettingsList>{run.caps.map(renderRow)}</SettingsList>
                </div>
            ))}
        </div>
    );
}

interface CapabilityRowProps {
    cap: AccessCapability;
    icon: ReactNode;
    /** The line under the name; the description when left out. */
    note?: ReactNode;
    /** Right of the row: a toggle, a lock, or nothing. */
    trailing?: ReactNode;
    /** Clicking the row does what the toggle does; left out, the row is inert. */
    onActivate?: () => void;
    /** Outside the ceiling: drawn faded. */
    locked?: boolean;
    /** The server cannot serve this integration (no app, key or binding): a chip says so beside the name. */
    notSetUp?: boolean;
}

/** "Not set up on this server", beside a capability whose integration the server cannot serve yet. */
function NotSetUpChip() {
    const { t } = useTranslation();
    return <span className={`${CHIP} shrink-0`} data-testid="capability-not-set-up">{availabilityReasonText(t, 'not_configured')}</span>;
}

export function CapabilityRow({ cap, icon, note, trailing, onActivate, locked = false, notSetUp = false }: CapabilityRowProps) {
    return (
        <div
            data-capability={cap.id}
            onClick={onActivate}
            className={cx('flex items-center gap-3 px-4 py-2.5', onActivate && 'cursor-pointer hover:bg-[var(--ui-bg-hover)]', locked && 'opacity-55')}
        >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]" aria-hidden="true">{icon}</span>
            <div className="min-w-0 flex-1">
                <p className={cx('m-0 flex min-w-0 items-center gap-2 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                    <span className="truncate" title={cap.name}>{cap.name}</span>
                    {notSetUp ? <NotSetUpChip /> : null}
                </p>
                {note ?? (cap.description
                    ? <p className={cx('m-0 truncate text-[var(--ui-text-muted)]', TEXT_SM)} title={cap.description}>{cap.description}</p>
                    : null)}
            </div>
            {trailing ? <span className="flex shrink-0 items-center" onClick={e => e.stopPropagation()}>{trailing}</span> : null}
        </div>
    );
}
