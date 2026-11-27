import { Building2, FolderOpen, Lock, Users } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_XS } from './cx';

/**
 * HomeChip: where an item lives and so who can open it (proposal 5.7.1). Next
 * to the title of a chat, meeting, document or project. Clicking it opens the
 * one Share dialog.
 *
 * CONTRACT (redesign round 2): the project-frame group owns the final look and
 * the wiring; the props stay as they are.
 */
export type ItemHome =
    | { kind: 'private' }
    | { kind: 'people'; count: number }
    | { kind: 'project'; projectName: string }
    | { kind: 'organisation' };

export interface HomeChipProps {
    home: ItemHome;
    /** Opens the Share dialog; without it the chip is a plain label. */
    onClick?: () => void;
    className?: string;
}

export function HomeChip({ home, onClick, className }: HomeChipProps) {
    const { t } = useTranslation();
    const { Icon, label } = describe(home, t);
    const body = (
        <>
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{label}</span>
        </>
    );
    const classes = cx(
        'inline-flex max-w-[240px] items-center gap-1.5 rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2.5 py-1 text-[var(--ui-text-muted)]',
        TEXT_XS,
        className,
    );
    if (!onClick) return <span className={classes} data-testid="home-chip">{body}</span>;
    return (
        <button type="button" onClick={onClick} className={cx(classes, 'hover:text-[var(--ui-text)]', FOCUS_RING)} data-testid="home-chip"
            aria-label={t('ui_kit.home.change', 'Who can open this: {where}. Change', { where: label })}>
            {body}
        </button>
    );
}

function describe(home: ItemHome, t: ReturnType<typeof useTranslation>['t']) {
    switch (home.kind) {
        case 'private': return { Icon: Lock, label: t('ui_kit.home.private', 'Private') };
        case 'people': return { Icon: Users, label: t('ui_kit.home.people', 'Shared with {count}', { count: home.count }) };
        case 'project': return { Icon: FolderOpen, label: home.projectName };
        case 'organisation': return { Icon: Building2, label: t('ui_kit.home.organisation', 'Whole organisation') };
    }
}
