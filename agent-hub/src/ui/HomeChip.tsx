import { Building2, FolderOpen, Lock, Users } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_XS } from './cx';

/**
 * HomeChip: where an item lives and so who can open it (proposal 5.7.1). Next
 * to the title of a chat, meeting, document or project. Clicking it opens the
 * one Share dialog.
 *
 * The text is the answer to "who can open this?": "Private", "Shared with 2",
 * "Kantoorverhuizing · 4 members", "Whole organisation". A project home may
 * name the people added on top of the members ("· 4 members + 1").
 *
 * CONTRACT (redesign round 2): the project-frame group owns the final look and
 * the wiring; the props stay as they are (the optional counts are additions).
 */
export type ItemHome =
    | { kind: 'private' }
    | { kind: 'people'; count: number }
    | { kind: 'project'; projectName: string; memberCount?: number; extraPeople?: number }
    | { kind: 'organisation' };

export interface HomeChipProps {
    home: ItemHome;
    /** Opens the Share dialog; without it the chip is a plain label. */
    onClick?: () => void;
    className?: string;
    /** The chip's own words where the home alone does not say it ("Team chat · 3", "Private with Bee"). */
    label?: string;
}

type T = ReturnType<typeof useTranslation>['t'];

/** The chip's words, also used by the Share dialog and row meta lines. */
export function homeLabel(home: ItemHome, t: T): string {
    switch (home.kind) {
        case 'private': return t('ui_kit.home.private', 'Private');
        case 'people': return t('ui_kit.home.people', 'Shared with {count}', { count: home.count });
        case 'organisation': return t('ui_kit.home.organisation', 'Whole organisation');
        case 'project': {
            if (home.memberCount == null) return home.projectName;
            const members = home.memberCount === 1
                ? t('project_frame.home.members_one', '1 member')
                : t('project_frame.home.members_other', '{count} members', { count: home.memberCount });
            const extra = home.extraPeople ? ` + ${home.extraPeople}` : '';
            return `${home.projectName} · ${members}${extra}`;
        }
    }
}

const ICON = { private: Lock, people: Users, project: FolderOpen, organisation: Building2 } as const;

export function HomeChip({ home, onClick, className, label: ownLabel }: HomeChipProps) {
    const { t } = useTranslation();
    const Icon = ICON[home.kind];
    const label = ownLabel || homeLabel(home, t);
    const body = (
        <>
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{label}</span>
        </>
    );
    const classes = cx(
        'inline-flex max-w-[280px] items-center gap-1.5 rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2.5 py-1 text-[var(--ui-text-muted)]',
        TEXT_XS,
        className,
    );
    if (!onClick) return <span className={classes} data-testid="home-chip" data-home={home.kind}>{body}</span>;
    return (
        <button type="button" onClick={onClick} className={cx(classes, 'hover:text-[var(--ui-text)]', FOCUS_RING)} data-testid="home-chip" data-home={home.kind}
            aria-label={t('ui_kit.home.change', 'Who can open this: {where}. Change', { where: label })}>
            {body}
        </button>
    );
}
