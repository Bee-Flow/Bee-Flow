import {
    ArrowRight, ArrowUpRight, Ban, CircleX, Eye, EyeOff, Globe, ScanSearch, TriangleAlert, UserCheck, Wrench,
    type LucideIcon,
} from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { reviewCopy, reviewHeading, settingName } from './overviewCopy';
import type { GoTo, PostureRow, Tone } from './types';
import { QUIET_BTN } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

/**
 * "3 things to review": the posture rows worth a second look, most urgent
 * first (see reviewItems in orgShieldPosture.js). The card is the Overview's
 * to-do list; the step cards below it are the full read-out.
 */

const ICONS: Record<string, LucideIcon> = {
    guard: CircleX,
    categories: ScanSearch,
    action: Ban,
    toolcalls: Wrench,
    eu: Globe,
    transparency: Eye,
    allowlist: EyeOff,
    dlp: UserCheck,
};

// Written out per tone: Tailwind only generates classes it can see.
const TILE: Record<Tone, string> = {
    error: 'bg-[var(--ui-warning-soft)] text-[var(--warning-ink)]',
    warn: 'bg-[var(--ui-warning-soft)] text-[var(--warning-ink)]',
    note: 'bg-[var(--ui-warning-soft)] text-[var(--warning-ink)]',
    suggest: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
    ok: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
};

/** The quiet action of the kit: a text button in ink, not a blue link. */
const LINK = `${QUIET_BTN} whitespace-nowrap`;

interface ActionProps {
    row: PostureRow;
    t: TranslateFn;
    onGoTo: GoTo;
    showActivity: boolean;
    onDiagnoseGuard?: () => void;
}

/** What the admin can do about one item: a jump to the setting, or for the scanner, a diagnosis. */
function ItemActions({ row, t, onGoTo, showActivity, onDiagnoseGuard }: ActionProps) {
    if (row.id === 'guard') {
        // Nothing on this screen fixes an absent scanner, so no "Change →".
        return onDiagnoseGuard ? (
            // Secondary: the save bar holds this view's one primary button.
            <Button variant="secondary" size="sm" onClick={onDiagnoseGuard}>
                {t('admin.shield_posture_diagnose', 'Diagnose')}
                <ArrowUpRight className="size-4" aria-hidden="true" />
            </Button>
        ) : null;
    }
    if (row.id === 'toolcalls') {
        return (
            <div className="flex gap-3 items-center flex-wrap justify-start @min-[560px]/pane:justify-end">
                {showActivity && (
                    <button type="button" onClick={() => onGoTo('activity')} className={LINK}>
                        {t('shield_overview.see_calls', 'See calls')}
                    </button>
                )}
                <Button variant="secondary" size="sm" onClick={() => onGoTo('detection')}>
                    {t('shield_overview.hold_back', 'Hold kinds back')}
                    <ArrowRight className="size-4" aria-hidden="true" />
                </Button>
            </div>
        );
    }
    if (!row.tab) return null;
    const tab = row.tab;
    return (
        <button
            type="button"
            onClick={() => onGoTo(tab)}
            aria-label={t('shield_overview.change_setting', 'Change {setting}', { setting: settingName(row.id, t) })}
            className={`${LINK} @min-[560px]/pane:pt-1.5`}
        >
            {t('admin.shield_posture_change', 'Change')}
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
        </button>
    );
}

function ReviewItem(props: ActionProps) {
    const { row, t } = props;
    const copy = reviewCopy(row, t);
    if (!copy) return null;
    const Icon = ICONS[row.id] || TriangleAlert;
    return (
        <li className="grid grid-cols-[28px_minmax(0,1fr)] @min-[560px]/pane:grid-cols-[28px_minmax(0,1fr)_auto] gap-x-3 gap-y-2 items-start px-4 py-4 border-t border-[var(--ui-border)]">
            <span aria-hidden="true" className={cx('size-7 rounded-[var(--ui-radius-sm)] grid place-items-center', TILE[row.tone])}>
                <Icon className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
                <p className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{copy.title}</p>
                <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)] text-pretty', TEXT_SM)}>{copy.body}</p>
            </div>
            {/* On a narrow pane the actions go under the text, so the finding keeps its width. */}
            <div className="col-start-2 @min-[560px]/pane:col-start-auto flex justify-start @min-[560px]/pane:justify-end empty:hidden">
                <ItemActions {...props} />
            </div>
        </li>
    );
}

interface Props {
    items: PostureRow[];
    hasEvidence: boolean;
    showActivity: boolean;
    t: TranslateFn;
    onGoTo: GoTo;
    onDiagnoseGuard?: () => void;
}

export default function ReviewCard({ items, hasEvidence, showActivity, t, onGoTo, onDiagnoseGuard }: Props) {
    if (items.length === 0) return null;
    const heading = reviewHeading(items.length, hasEvidence, t);
    return (
        <section
            aria-labelledby="org-shield-review-title"
            className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[color-mix(in_srgb,var(--ui-warning)_45%,transparent)] overflow-hidden"
        >
            <div className="flex items-center gap-2 flex-wrap px-4 py-3 bg-[var(--ui-warning-soft)]">
                <TriangleAlert className="size-4 text-[var(--warning-ink)]" aria-hidden="true" />
                <h3 id="org-shield-review-title" className="m-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                    {heading.title}
                </h3>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{heading.basis}</span>
            </div>
            <ul className="m-0 p-0 list-none">
                {items.map(row => (
                    <ReviewItem
                        key={row.id}
                        row={row}
                        t={t}
                        onGoTo={onGoTo}
                        showActivity={showActivity}
                        onDiagnoseGuard={onDiagnoseGuard}
                    />
                ))}
            </ul>
        </section>
    );
}
