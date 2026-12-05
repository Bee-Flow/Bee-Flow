import { Building2, ChevronDown, ChevronRight, Users as UsersIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { nOf } from '@/utils/plural';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import PeopleRow from './PeopleRow';
import type { PeopleRowProps, PeopleUser } from './PeopleRow';

/**
 * A collapsible directory section — one organisation (with its groups nested
 * inside), one group, or the "No organisation" / "No group" bucket.
 *
 * The org status chip does NOT go through shared/statusTokens: that enum is a
 * run/job vocabulary (success, running, queued, …) and tokenFor() falls back to
 * `idle` for anything outside it — so an org with status 'suspended' would
 * render as "Idle", which is simply false. An org lifecycle is its own
 * vocabulary, so it gets its own two-entry map. 'active' is the norm and shows
 * no chip at all.
 *
 * Separators use `--ui-border`, not `--border-subtle`: the subtle token is
 * rgba(255,255,255,.06) and effectively vanishes in the high-contrast theme.
 */
const ORG_STATUS_CHIP: Record<string, string> = {
    suspended: 'bg-[var(--ui-warning-soft)] text-[var(--ui-text)]',
    archived: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
};

interface PeopleSectionBase {
    key: string;
    title: string;
    subtitle?: string | null;
    isGlobal?: boolean;
    orphaned?: boolean;
    count: number;
    users: PeopleUser[];
    subsections?: PeopleSection[];
}

/** The quiet chip of a section header (Global, Unknown organisation, a lifecycle). */
const SECTION_CHIP = cx('shrink-0 rounded-full px-2 py-0.5', TEXT_XS);

/** Sections nest one level (an organisation's groups): the inner header steps in. */
const DEPTH_INDENT = ['pl-5', 'pl-9', 'pl-[3.25rem]'];

/** An organisation section; only these carry a lifecycle status. */
interface OrgSection extends PeopleSectionBase {
    kind: 'org';
    status: string;
}

interface OtherSection extends PeopleSectionBase {
    kind?: 'group' | 'all' | 'none';
    status?: string;
}

type PeopleSection = OrgSection | OtherSection;

interface PeopleGroupSectionProps {
    section: PeopleSection;
    rowProps?: Partial<PeopleRowProps>;
    defaultOpen?: boolean;
    orgChipsFor?: (user: PeopleUser) => string[];
    depth?: number;
}

export default function PeopleGroupSection({
    section,
    rowProps,
    defaultOpen = true,
    orgChipsFor = () => [],
    depth = 0,
}: PeopleGroupSectionProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(defaultOpen);
    const Chevron = open ? ChevronDown : ChevronRight;
    const isOrg = section.kind === 'org';
    const Icon = isOrg ? Building2 : UsersIcon;
    const headingId = `people-section-${section.key}`;

    // Only orgs carry a lifecycle, and only a non-active one is worth a chip.
    const statusChip = isOrg ? ORG_STATUS_CHIP[section.status] : null;
    const statusLabel = isOrg
        ? {
            suspended: t('admin.sec_people_org_suspended', 'Suspended'),
            archived: t('admin.sec_people_org_archived', 'Archived'),
        }[section.status]
        : null;

    return (
        <div className="border-b border-[var(--ui-border)] last:border-b-0" role="group" aria-labelledby={headingId}>
            <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
                className={cx(
                    'flex w-full items-center gap-2 bg-[var(--ui-bg-subtle)] py-2.5 pr-5 text-left transition-colors hover:bg-[var(--ui-bg-hover)]',
                    DEPTH_INDENT[Math.min(depth, DEPTH_INDENT.length - 1)],
                    FOCUS_RING_INSET,
                )}
            >
                <Chevron className="size-4 shrink-0 text-[var(--ui-text-subtle)]" strokeWidth={1.75} aria-hidden="true" />
                <Icon className="size-4 shrink-0 text-[var(--ui-text-subtle)]" strokeWidth={1.75} aria-hidden="true" />

                <h3 id={headingId} className={cx('m-0 truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {section.title}
                </h3>

                {section.subtitle && (
                    <span className={cx('truncate text-[var(--ui-text-muted)]', TEXT_SM)}>· {section.subtitle}</span>
                )}
                {section.isGlobal && (
                    <span className={cx(SECTION_CHIP, 'bg-[var(--ui-bg-surface)] text-[var(--ui-text-muted)]')}>
                        {t('admin.sec_people_global_group', 'Global')}
                    </span>
                )}
                {section.orphaned && (
                    <span className={cx(SECTION_CHIP, 'bg-[var(--ui-bg-surface)] text-[var(--ui-text-muted)]')}>
                        {t('admin.sec_people_unknown_org', 'Unknown organisation')}
                    </span>
                )}

                <span className="ml-auto flex shrink-0 items-center gap-2">
                    {statusChip && (
                        <span className={cx(SECTION_CHIP, statusChip)}>{statusLabel}</span>
                    )}
                    <span className={cx('tabular-nums text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {nOf(t, 'admin_people.summary_people', section.count, '{count} person', '{count} people')}
                    </span>
                </span>
            </button>

            {open && (
                <div>
                    {section.subsections?.length
                        ? section.subsections.map((sub) => (
                            <PeopleGroupSection
                                key={sub.key}
                                section={{ ...sub, kind: 'group' }}
                                rowProps={rowProps}
                                orgChipsFor={orgChipsFor}
                                depth={depth + 1}
                            />
                        ))
                        : section.users.map((u) => (
                            <PeopleRow key={u.id} user={u} orgChips={orgChipsFor(u)} {...rowProps} />
                        ))}
                </div>
            )}
        </div>
    );
}
