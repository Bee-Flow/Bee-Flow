import { RefreshCw, Award, ScrollText, Users as UsersIcon, Activity } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useCan } from '../../components/licensing/Gate';

import { useTranslation } from '../../hooks/useTranslation';
import type { TranslateFn } from '../../hooks/useTranslation';
import { API_BASE } from '../../utils/helpers';
import type { SettingsUser } from './shell/settingsShellTypes';
import AcademyContentEditor from './learning/admin/AcademyContentEditor';
import RequiredTrainingPanel from './learning/admin/RequiredTrainingPanel';
import AssignmentsPanel from '@/components/admin/learning/AssignmentsPanel';
import AssignedProgress from '@/components/admin/learning/AssignedProgress';
import TrainingRecordExport from '@/components/admin/learning/TrainingRecordExport';
import type { AssignedCourse } from '@/components/admin/learning/learningTeamApi';
import { useOrgAcademyOverviewQuery } from '../../api/queries/orgReports';
import { CHIP_WARNING } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { SearchField, Select } from '@/ui/fields';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';

/** A card: a border on the surface, no shadow. */
const CARD = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';
/** The id prefix of the page's tabs and their panels. */
const TABS_ID = 'org-academy';

/** GET /ai/learning/org-overview (server/learning/orgOverview.js). */
interface AcademyMember {
    userId: string;
    displayName: string;
    email: string | null;
    avatar: string | null;
    avatarType: string | null;
    lessonsDone: number;
    coursesDone: string[];
    badges: string[];
    certificates: AcademyCertificate[];
    lastActivity: string | null;
    /** Per assigned course: status, completion date, quiz score (learning/assignments.mts). */
    assigned?: AssignedCourse[];
}

interface AcademyCertificate {
    certificateId: string;
    level: string | null;
    issuedAt: string | null;
}

interface AcademyCourse {
    id: string;
    title: string;
    lessonCount: number;
}

interface AcademyTotals {
    members: number;
    coursesCompleted: number;
    badges: number;
    certificatesIssued: number;
    activeLast30d: number;
}

interface AcademyOverview {
    orgId: string;
    generatedAt: string;
    courses: AcademyCourse[];
    totals: AcademyTotals;
    members: AcademyMember[];
    /** Every course an assignment can name (built-in and the organisation's own), for its title. */
    assignableCourses?: Array<{ id: string; title: string; own: boolean }>;
}

interface StatCardProps {
    icon: LucideIcon;
    label: string;
    value: string | number;
}

/**
 * OrgAcademyPanel — org-admin Academy hub. The Overview tab is the team
 * learning progress view: who completed which courses, earned which badges,
 * and holds which certificates. Read-only (data comes from
 * GET /ai/learning/org-overview, a 60s-cached server aggregation);
 * certificates show level + issue date only, never serials.
 *
 * When the org has the Academy Custom Courses beta (`learning_custom_content`)
 * a second Content tab exposes the course authoring surface
 * (AcademyContentEditor).
 *
 * Team learning (components/admin/learning/): the Assignments tab gives a
 * course or path to everyone or a group; the Overview adds each person's
 * status on what was assigned, and the training record export.
 */

const TableSkeleton = () => (
    <div className="animate-pulse space-y-2 p-5">
        {[...Array(5)].map((_, i) => (
            <div key={i} className="h-12 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]" />
        ))}
    </div>
);

function relativeTime(iso: string | null, t: TranslateFn) {
    if (!iso) return t('org.academy.never', 'Not started');
    const diffMs = Date.now() - new Date(iso).getTime();
    const days = Math.floor(diffMs / 86_400_000);
    if (days <= 0) return t('org.academy.today', 'Today');
    if (days === 1) return t('org.academy.yesterday', 'Yesterday');
    if (days < 30) return t('org.academy.days_ago', '{n} days ago').replace('{n}', String(days));
    const months = Math.floor(days / 30);
    if (months < 12) return t('org.academy.months_ago', '{n}mo ago').replace('{n}', String(months));
    return new Date(iso).toLocaleDateString();
}

/** One total: an ink tile, so the four read as one row rather than four colours. */
const StatCard = ({ icon: Icon, label, value }: StatCardProps) => (
    <div className={cx(CARD, 'flex items-center gap-3 p-4')}>
        <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]">
            <Icon className="size-[18px] text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
        </div>
        <div className="min-w-0">
            <div className="text-[22px] font-semibold leading-7 tabular-nums text-[var(--ui-text)]">{value}</div>
            <div className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{label}</div>
        </div>
    </div>
);

const MemberAvatar = ({ m }: { m: AcademyMember }) => {
    if (m.avatarType === 'emoji' && m.avatar) {
        return <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--ui-bg-subtle)] text-lg">{m.avatar}</div>;
    }
    if (m.avatar && (m.avatarType === 'image' || m.avatarType === 'url' || m.avatar.startsWith('http') || m.avatar.startsWith('/'))) {
        return <img src={m.avatar.startsWith('/') ? `${API_BASE}${m.avatar}` : m.avatar} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />;
    }
    return (
        <div className={cx('flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--ui-bg-subtle)] font-semibold text-[var(--ui-text)]', TEXT_MD)}>
            {(m.displayName || '?')[0].toUpperCase()}
        </div>
    );
};

function OrgAcademyOverview() {
    const { t } = useTranslation();
    const overview = useOrgAcademyOverviewQuery<AcademyOverview>();
    const data = overview.data ?? null;
    const loading = overview.isFetching;
    const error = overview.isError ? t('org.academy.load_failed', 'Could not load the learning overview.') : null;
    const load = () => { overview.refetch(); };
    const [query, setQuery] = useState('');
    const [courseFilter, setCourseFilter] = useState('');


    const members = useMemo(() => {
        let rows = data?.members || [];
        const q = query.trim().toLowerCase();
        if (q) {
            rows = rows.filter((m: AcademyMember) =>
                (m.displayName || '').toLowerCase().includes(q) || (m.email || '').toLowerCase().includes(q));
        }
        if (courseFilter) rows = rows.filter((m: AcademyMember) => (m.coursesDone || []).includes(courseFilter));
        // Most recently active first; never-started members sink to the bottom.
        return [...rows].sort((a: AcademyMember, b: AcademyMember) => (b.lastActivity || '').localeCompare(a.lastActivity || ''));
    }, [data, query, courseFilter]);

    const courses = data?.courses || [];
    const totals: Partial<AcademyTotals> = data?.totals || {};

    return (
        <div>
            {/* The page title sits above the tabs (OrgAcademyPanel); this tab
                keeps only its own Refresh. */}
            <div className="mb-4 flex justify-end">
                <Button variant="secondary" onClick={load} disabled={loading}
                    title={t('org.academy.refresh', 'Refresh')}>
                    <RefreshCw className={cx('size-4', loading && 'animate-spin')} strokeWidth={1.75} aria-hidden="true" />
                    {t('org.academy.refresh', 'Refresh')}
                </Button>
            </div>

            {error && (
                <div className={cx(CARD, 'mb-4 p-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {error}
                </div>
            )}

            {!error && (
                <>
                    {/* Totals */}
                    <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <StatCard icon={UsersIcon}
                            label={t('org.academy.members', 'Members')} value={totals.members ?? '—'} />
                        <StatCard icon={Award}
                            label={t('org.academy.courses_completed', 'Courses completed')} value={totals.coursesCompleted ?? '—'} />
                        <StatCard icon={ScrollText}
                            label={t('org.academy.certificates', 'Certificates issued')} value={totals.certificatesIssued ?? '—'} />
                        <StatCard icon={Activity}
                            label={t('org.academy.active_30d', 'Active last 30 days')} value={totals.activeLast30d ?? '—'} />
                    </div>

                    {/* Filters */}
                    <div className="flex items-center gap-2 mb-3 flex-wrap">
                        <SearchField value={query} onChange={setQuery}
                            label={t('org.academy.search', 'Search members…')}
                            placeholder={t('org.academy.search', 'Search members…')}
                            wrapperClassName="min-w-[200px] flex-1" />
                        <Select value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)}
                            aria-label={t('org.academy.all_courses', 'All courses')}
                            wrapperClassName="w-auto">
                            <option value="">{t('org.academy.all_courses', 'All courses')}</option>
                            {courses.map((c: AcademyCourse) => (
                                <option key={c.id} value={c.id}>{t('org.academy.completed_prefix', 'Completed:')} {c.title}</option>
                            ))}
                        </Select>
                    </div>

                    {/* Member table */}
                    <div className={cx(CARD, 'overflow-hidden')}>
                        {loading && !data ? (
                            <TableSkeleton />
                        ) : members.length === 0 ? (
                            <div className={cx('p-8 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {query || courseFilter
                                    ? t('org.academy.no_matches', 'No members match the current filters.')
                                    : t('org.academy.empty', 'No learning activity in your organisation yet.')}
                            </div>
                        ) : (
                            <div className="divide-y divide-[var(--ui-border)]">
                                {/* Header row */}
                                <div className={cx('hidden items-center gap-4 px-5 py-2 font-medium text-[var(--ui-text-muted)] md:flex', TEXT_XS)}>
                                    <span className="w-9" />
                                    <span className="flex-1">{t('org.academy.col_member', 'Member')}</span>
                                    <span className="w-36">{t('org.academy.col_courses', 'Courses')}</span>
                                    <span className="w-16 text-center">{t('org.academy.col_badges', 'Badges')}</span>
                                    <span className="w-44">{t('org.academy.col_certs', 'Certificates')}</span>
                                    <span className="w-24 text-right">{t('org.academy.col_activity', 'Last activity')}</span>
                                </div>
                                {members.map((m: AcademyMember) => (
                                    <div key={m.userId} className="flex flex-wrap items-center gap-4 px-5 py-3 transition-colors hover:bg-[var(--ui-bg-hover)] md:flex-nowrap">
                                        <MemberAvatar m={m} />
                                        <div className="min-w-0 flex-1">
                                            <div className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{m.displayName}</div>
                                            {m.email && <div className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{m.email}</div>}
                                        </div>
                                        {/* Course completion dots */}
                                        <div className="flex w-36 shrink-0 items-center gap-2" aria-label={t('org.academy.col_courses', 'Courses')}>
                                            {/* Many courses wrap onto a second row rather than squeezing the dots. */}
                                            <span className="flex min-w-0 flex-1 flex-wrap gap-1">
                                                {courses.map((c: AcademyCourse) => {
                                                    const done = (m.coursesDone || []).includes(c.id);
                                                    return (
                                                        <span key={c.id} title={`${c.title}${done ? ' ✓' : ''}`}
                                                            className={cx('inline-block size-2.5 shrink-0 rounded-full', done ? 'bg-[var(--ui-success)]' : 'border-[1.5px] border-[var(--ui-border-strong)] bg-transparent')} />
                                                    );
                                                })}
                                            </span>
                                            <span className={cx('shrink-0 tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>
                                                {(m.coursesDone || []).length}/{courses.length}
                                            </span>
                                        </div>
                                        {/* Badges */}
                                        <div className={cx('w-16 shrink-0 text-center text-[var(--ui-text)]', TEXT_MD)}>
                                            {(m.badges || []).length > 0 ? `🏅 ${m.badges.length}` : '—'}
                                        </div>
                                        {/* Certificates */}
                                        <div className="w-44 flex items-center gap-1 flex-wrap flex-shrink-0">
                                            {(m.certificates || []).length === 0 ? (
                                                <span className={cx('text-[var(--ui-text-muted)]', TEXT_MD)}>—</span>
                                            ) : m.certificates.map((cert: AcademyCertificate) => (
                                                <span key={cert.certificateId}
                                                    title={cert.issuedAt ? new Date(cert.issuedAt).toLocaleDateString() : ''}
                                                    className={CHIP_WARNING}>
                                                    📜 {cert.level || cert.certificateId}
                                                </span>
                                            ))}
                                        </div>
                                        {/* Last activity */}
                                        <div className={cx('w-24 shrink-0 text-right text-[var(--ui-text-muted)]', TEXT_XS)}>
                                            {relativeTime(m.lastActivity, t)}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {data && <AssignedProgress members={data.members || []} courses={data.assignableCourses || courses} />}

                    <div className="mt-6">
                        <TrainingRecordExport source="learning" />
                    </div>
                </>
            )}
        </div>
    );
}

interface OrgAcademyPanelProps {
    user?: SettingsUser | null;
}

export default function OrgAcademyPanel(_props: OrgAcademyPanelProps) {
    const { t } = useTranslation();
    const canAuthor = useCan('learning_custom_content');
    const [tab, setTab] = useState<string>('overview');

    // Required training is always available — it governs the built-in courses,
    // so it does not depend on the custom-content beta the Content tab needs.
    const items = [
        { id: 'overview', label: t('org.academy.tab_overview', 'Overview') },
        { id: 'assignments', label: t('learn_admin.tab_assignments', 'Assignments') },
        { id: 'required', label: t('org.academy.tab_required', 'Required training') },
        ...(canAuthor ? [{ id: 'content', label: t('org.academy.tab_content', 'Content') }] : []),
    ];

    return (
        <div>
            {/* The page title (the rail's "Learning Center") and its description
                (org.academy.subtitle) are the dashboard frame's (AdminPage). */}
            <Tabs
                value={tab}
                onChange={setTab}
                label={t('admin_nav.learning_center', 'Learning Center')}
                idPrefix={TABS_ID}
                className="mb-6"
                items={items}
            />
            <div role="tabpanel" id={tabPanelId(TABS_ID, tab)} aria-labelledby={tabId(TABS_ID, tab)}>
                {tab === 'overview' && <OrgAcademyOverview />}
                {tab === 'assignments' && <AssignmentsPanel />}
                {tab === 'required' && <RequiredTrainingPanel />}
                {tab === 'content' && canAuthor && <AcademyContentEditor />}
            </div>
        </div>
    );
}
