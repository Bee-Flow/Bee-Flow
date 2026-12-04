// Projects (proposal 5.7.3): the standard Library page. Two tabs, Projects
// and My tasks. A card shows what helps choose: name, one line of
// description, who is in it, my role there (Owner, Editor, Viewer), my open
// tasks there and the last activity. The filter chips say how many projects
// each holds. Archived projects are an option of the filter, not a view of
// their own.

import { Archive, Folder, FolderOpen, Plus } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import type { Project, ProjectRole } from '../../api/queries/projects';
import useRelativeTime from '../../hooks/useRelativeTime';
import useTranslation from '../../hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { IconButton } from '@/ui/IconButton';
import { useProjectPinItem } from '@/components/shell/sidebar/useProjectPinItem';
import { EmptyState } from '@/ui/EmptyState';
import { FilterChip } from '@/ui/FilterChip';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { Tabs } from '@/ui/Tabs';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { SearchField, Select } from '@/ui/fields';
import MyTasksTab from './frame/MyTasksTab';
import { useProjectFacts, type ProjectFacts } from './frame/projectFacts';
import { projectIcon, projectTileStyle } from './workspace/projectVisuals';
import { RequireTier } from './workspace/studioParts';
import { toWorkspaceUser, type AppUserLike } from './workspace/types';
import { Avatar, ErrorText, Skeleton } from './workspace/workspaceUi';

export interface ProjectsHomeProps {
    projects: Project[];
    /** Archived projects (`archivedAt` set), for the "Archived" filter. The main list never holds them. */
    archivedProjects?: Project[];
    loading?: boolean;
    error?: string | null;
    user: AppUserLike | null;
    onSelectProject: (project: Project) => void;
    onCreateProject: () => void;
    onClose: () => void;
    /** Opens a project on one of its tabs, e.g. a task from "My tasks". Absent: the project's overview. */
    onOpenProjectTab?: (project: Project, tab: string, sub: string | null) => void;
    /** My tasks is on screen, at this place (`''`, its view, its view and a task); null: the projects. Absent: this page keeps it itself. */
    myTasks?: string | null;
    /** Go to a place in My tasks, or (null) back to the projects. */
    onMyTasks?: (sub: string | null) => void;
}

type Filter = 'all' | 'mine' | 'shared' | 'archived';
type Sort = 'recent' | 'az';
type Place = 'projects' | 'tasks';

/** The caller's role in a list row. Unknown stays unknown: it is neither "mine" nor "shared". */
export function listRole(project: Project, userId: string | undefined): ProjectRole | null {
    const role = project.permission || project.role;
    if (role === 'owner' || role === 'editor' || role === 'viewer') return role;
    return userId && project.ownerId === userId ? 'owner' : null;
}

function stamp(p: Project): number {
    const n = Date.parse(p.updatedAt || p.createdAt || '');
    return Number.isNaN(n) ? 0 : n;
}

function useVisibleProjects(projects: Project[], userId: string | undefined, query: string, filter: Filter, sort: Sort) {
    return useMemo(() => {
        const q = query.trim().toLowerCase();
        const rows = projects.filter((p) => {
            const role = listRole(p, userId);
            if (filter === 'mine' && role !== 'owner') return false;
            if (filter === 'shared' && (role === null || role === 'owner')) return false;
            return !q || `${p.name || ''} ${p.description || ''}`.toLowerCase().includes(q);
        });
        return rows.sort((a, b) => (sort === 'az'
            ? (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' })
            : stamp(b) - stamp(a)));
    }, [projects, userId, query, filter, sort]);
}

function Faces({ people }: { people: NonNullable<ProjectFacts['people']> }) {
    const shown = people.slice(0, 4);
    const extra = people.length - shown.length;
    return (
        <span className="inline-flex items-center -space-x-1.5" aria-hidden="true">
            {shown.map((p) => <Avatar key={p.id} size="sm" name={p.name} color={p.color} />)}
            {extra > 0 && <span className={cx('pl-2.5 text-[var(--ui-text-muted)]', TEXT_XS)}>+{extra}</span>}
        </span>
    );
}

type Translate = ReturnType<typeof useTranslation>['t'];

/** My role by name, the same three words as everywhere (Owner, Editor, Viewer); unknown stays unsaid. */
function roleName(t: Translate, role: ProjectRole | null): string {
    if (role === 'owner') return t('project_home.role.owner', 'Owner');
    if (role === 'editor') return t('project_home.role.editor', 'Editor');
    if (role === 'viewer') return t('project_home.role.viewer', 'Viewer');
    return '';
}

/** Pin to the sidebar: the person's own shortcut (LOSS-AUDIT 2.5). Shown on hover, on focus, and while pinned. */
function CardPin({ projectId }: { projectId: string }) {
    const pin = useProjectPinItem(projectId);
    return (
        <IconButton icon={pin.icon} label={pin.label} size="sm" pressed={pin.pinned} onClick={pin.onSelect}
            className={cx('absolute right-2 top-2 z-10', pin.pinned ? '' : 'opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100')}
            data-testid={`project-pin-${projectId}`} />
    );
}

/** The project's coloured tile. One without an icon of its own wears the folder line icon: the folder emoji drew differently on every system. */
function ProjectTile({ project }: { project: Project }) {
    return (
        <span className="grid place-items-center self-start" style={projectTileStyle(project.color, 32)} aria-hidden="true">
            {project.icon?.trim() ? projectIcon(project.icon) : <Folder className="size-4" strokeWidth={1.75} />}
        </span>
    );
}

function ProjectCard({ project, role, facts, onOpen }: { project: Project; role: ProjectRole | null; facts: ProjectFacts | undefined; onOpen: () => void }) {
    const { t } = useTranslation();
    const rel = useRelativeTime();
    const open = facts?.myOpenTasks?.length ?? null;
    const when = project.updatedAt ? rel(project.updatedAt) : '';
    const tasks = open === null ? '' : open === 1
        ? t('project_frame.card.tasks_one', '1 open task for you')
        : t('project_frame.card.tasks_other', '{count} open tasks for you', { count: open });
    const people = facts?.people ?? null;
    return (
        <div data-testid={`project-card-${project.id}`} className="group/card relative flex">
            {!project.archivedAt && <CardPin projectId={project.id} />}
            <Card
                title={project.name || t('project_home.untitled', 'Untitled')}
                description={project.description || undefined}
                onSelect={onOpen}
                media={<ProjectTile project={project} />}
                footer={(
                    <>
                        {people && people.length > 0 && <Faces people={people} />}
                        <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)} data-testid={`project-meta-${project.id}`}>
                            {/* Each part stays on one line ("2 d ago" never breaks after the 2); the line breaks between them. */}
                            {[roleName(t, role), tasks, when].filter(Boolean).map((part, i) => <Fragment key={i}>{i > 0 && ' · '}<span className="whitespace-nowrap">{part}</span></Fragment>)}
                        </span>
                        {project.archivedAt && (
                            <span className={cx('inline-flex items-center gap-1 text-[var(--ui-text-muted)]', TEXT_XS)} data-testid={`project-archived-chip-${project.id}`}>
                                <Archive className="size-3" aria-hidden="true" />
                                {t('project_home.archived.chip', 'Archived')}
                            </span>
                        )}
                    </>
                )}
            />
        </div>
    );
}

function NoMatchesRow({ text, action }: { text: string; action: React.ReactNode }) {
    return (
        <div className={cx('flex items-center justify-between gap-3 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="projects-no-match">
            <span>{text}</span>
            {action}
        </div>
    );
}

/** How many projects each chip holds: the same rule as the filter itself. */
function useFilterCounts(list: Project[], archivedList: Project[], userId: string | undefined): Record<Exclude<Filter, 'all'>, number> {
    return useMemo(() => {
        const roles = list.map((p) => listRole(p, userId));
        return {
            mine: roles.filter((r) => r === 'owner').length,
            shared: roles.filter((r) => r !== null && r !== 'owner').length,
            archived: archivedList.length,
        };
    }, [list, archivedList, userId]);
}

function Toolbar({ query, setQuery, filter, setFilter, sort, setSort, counts }: {
    query: string; setQuery: (v: string) => void;
    filter: Filter; setFilter: (v: Filter) => void;
    sort: Sort; setSort: (v: Sort) => void;
    counts: Record<Exclude<Filter, 'all'>, number>;
}) {
    const { t } = useTranslation();
    // A chip that would show nothing is left out (GUI review 2026-11-30: "Shared with me 0"), unless it is the one chosen.
    const all: Array<{ id: Exclude<Filter, 'all'>; label: string }> = [
        { id: 'mine', label: t('project_frame.list.owned', 'Owned by me') },
        { id: 'shared', label: t('project_home.list.filter_shared', 'Shared with me') },
        { id: 'archived', label: t('project_home.list.filter_archived', 'Archived') },
    ];
    const chips = all.filter((c) => counts[c.id] > 0 || filter === c.id);
    return (
        <>
            <SearchField value={query} onChange={setQuery} label={t('project_frame.list.filter', 'Filter projects…')} wrapperClassName="w-64 max-w-full" data-testid="projects-search" />
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('project_home.list.filter', 'Show')} data-testid="projects-filter">
                {chips.map((c) => <FilterChip key={c.id} label={c.label} count={counts[c.id]} selected={filter === c.id} onChange={(on) => setFilter(on ? c.id : 'all')} />)}
            </div>
            <Select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t('project_home.list.sort', 'Sort')} wrapperClassName="ml-auto">
                <option value="recent">{t('project_home.list.sort_recent', 'Recent')}</option>
                <option value="az">{t('project_home.list.sort_az', 'A–Z')}</option>
            </Select>
        </>
    );
}

function NoMatches({ filter, query, archivedHits, onClear, onArchived }: {
    filter: Filter; query: string;
    /** Archived projects this search or page would show under "Archived". */
    archivedHits: number;
    onClear: () => void; onArchived: () => void;
}) {
    const { t } = useTranslation();
    if (filter === 'all' && !query.trim()) {
        return (
            <NoMatchesRow text={t('project_flow.list.all_archived', 'All your projects are archived.')}
                action={<Button size="sm" onClick={onArchived}>{t('project_flow.list.show_archived', 'Show archived projects')}</Button>} />
        );
    }
    let text = t('project_home.list.no_match', 'No projects match “{q}”.', { q: query.trim() });
    if (!query.trim()) {
        text = filter === 'archived'
            ? t('project_home.list.none_archived', 'No archived projects.')
            : filter === 'shared'
            ? t('project_home.list.none_shared', 'Nobody has shared a project with you yet.')
            : t('project_home.list.none_mine', 'You do not own any projects yet.');
    }
    return (
        <NoMatchesRow
            text={archivedHits > 0
                ? `${text} ${archivedHits === 1 ? t('project_flow.list.archived_hit_one', '1 archived project does match.') : t('project_flow.list.archived_hit_other', '{count} archived projects do match.', { count: archivedHits })}`
                : text}
            action={archivedHits > 0
                ? <Button size="sm" onClick={onArchived}>{t('project_flow.list.show_archived', 'Show archived projects')}</Button>
                : <Button size="sm" onClick={onClear}>{t('project_home.list.show_all', 'Show all projects')}</Button>} />
    );
}

function ProjectsList({ list, archivedList, loading, error, user, filter, query, sort, onClear, onArchived, onSelectProject, onCreateProject }: {
    list: Project[]; archivedList: Project[]; loading?: boolean; error?: string | null; user: AppUserLike | null;
    filter: Filter; query: string; sort: Sort; onClear: () => void; onArchived: () => void; onSelectProject: (p: Project) => void; onCreateProject: () => void;
}) {
    const { t } = useTranslation();
    const visible = useVisibleProjects(filter === 'archived' ? archivedList : list, user?.id, query, filter, sort);
    const archivedHits = useVisibleProjects(archivedList, user?.id, query, 'all', sort).length;
    const facts = useProjectFacts(visible, user?.id);
    if (loading && list.length === 0) return <Skeleton rows={3} variant="cards" label={t('project_home.loading', 'Loading…')} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" barClassName="!h-32" />;
    if (error && list.length === 0) return <ErrorText testId="projects-error">{t('project_home.list.load_failed', 'Could not load your projects: {error}', { error })}</ErrorText>;
    if (list.length === 0 && archivedList.length === 0) {
        return (
            <div data-testid="projects-empty">
                <EmptyState icon={FolderOpen}
                    message={t('project_frame.list.empty', 'A project keeps the chats, tasks, meetings and documents of one piece of work together, and lets you work on it with colleagues.')}
                    action={<Button variant="primary" icon={Plus} onClick={onCreateProject} data-testid="projects-empty-create">{t('project_home.list.new', 'New project')}</Button>} />
            </div>
        );
    }
    if (visible.length === 0) return <NoMatches filter={filter} query={query} archivedHits={filter !== 'archived' && query.trim() ? archivedHits : 0} onClear={onClear} onArchived={onArchived} />;
    return (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {visible.map((p) => <ProjectCard key={p.id} project={p} role={listRole(p, user?.id)} facts={facts[p.id]} onOpen={() => onSelectProject(p)} />)}
        </div>
    );
}

/** The place on this page: the address when the host keeps one, else this page's own state. */
function useMyTasksRoute({ myTasks, onMyTasks }: Pick<ProjectsHomeProps, 'myTasks' | 'onMyTasks'>): [string | null, (sub: string | null) => void] {
    const [own, setOwn] = useState<string | null>(null);
    return onMyTasks ? [myTasks ?? null, onMyTasks] : [own, setOwn];
}

function ProjectsHomeInner({ myTasks, onMyTasks, projects, archivedProjects, loading, error, user, onSelectProject, onCreateProject, onOpenProjectTab }: ProjectsHomeProps) {
    const { t } = useTranslation();
    const [myTasksPlace, goMyTasks] = useMyTasksRoute({ myTasks, onMyTasks });
    const place: Place = myTasksPlace === null ? 'projects' : 'tasks';
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<Filter>('all');
    const [sort, setSort] = useState<Sort>('recent');
    const list = useMemo(() => (Array.isArray(projects) ? projects : []), [projects]);
    const archivedList = useMemo(() => (Array.isArray(archivedProjects) ? archivedProjects : []).filter((p) => !!p.archivedAt), [archivedProjects]);
    const facts = useProjectFacts(list, user?.id);
    const myTaskCount = Object.values(facts).reduce((n, f) => n + (f.myOpenTasks?.length ?? 0), 0);
    const counts = useFilterCounts(list, archivedList, user?.id);

    const header = (
        // One primary per page: on My tasks that is "New task", in its toolbar.
        <PageHeader title={t('project_home.list.title', 'Projects')}
            primary={place === 'tasks' ? undefined : <Button variant="primary" size="sm" icon={Plus} onClick={onCreateProject} data-testid="projects-create">{t('project_home.list.new', 'New project')}</Button>} />
    );
    const tabs = (
        <Tabs idPrefix="projects-place" label={t('project_home.list.title', 'Projects')} value={place} onChange={(next: Place) => goMyTasks(next === 'tasks' ? '' : null)}
            items={[
                { id: 'projects', label: t('project_home.list.title', 'Projects') },
                { id: 'tasks', label: t('project_frame.list.my_tasks', 'My tasks'), count: myTaskCount },
            ]} />
    );
    return (
        <div className="h-full bg-[var(--ui-bg-surface)]" data-testid="projects-home">
            <LibraryPage header={header} tabs={tabs}
                description={place === 'projects' ? t('project_frame.list.purpose', 'Work towards a goal with Bee, on your own or with colleagues, and keep conversations, tasks and documents together.') : undefined}
                toolbar={place === 'projects' && (list.length > 0 || archivedList.length > 0) ? (
                    <Toolbar query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} sort={sort} setSort={setSort} counts={counts} />
                ) : undefined}>
                {place === 'projects' ? (
                    <ProjectsList list={list} archivedList={archivedList} loading={loading} error={error} user={user} filter={filter} query={query} sort={sort}
                        onClear={() => { setQuery(''); setFilter('all'); }} onArchived={() => setFilter('archived')} onSelectProject={onSelectProject} onCreateProject={onCreateProject} />
                ) : (
                    <MyTasksTab projects={list} facts={facts} currentUser={toWorkspaceUser(user)} place={myTasksPlace ?? ''} onPlace={goMyTasks} onOpenProject={onSelectProject}
                        onOpenProjectTab={(project, tab, sub) => (onOpenProjectTab ? onOpenProjectTab(project, tab, sub) : onSelectProject(project))} />
                )}
            </LibraryPage>
        </div>
    );
}

/** Licence-gated: without the `projects` feature the upgrade panel shows instead. */
export default function ProjectsHome(props: ProjectsHomeProps) {
    return (
        <RequireTier feature="projects">
            <ProjectsHomeInner {...props} />
        </RequireTier>
    );
}
