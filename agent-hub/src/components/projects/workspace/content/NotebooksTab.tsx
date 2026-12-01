import { useMovedAway } from '@/pages/documents/project/useMovedAway';
import { useNotebookDetail } from '@/pages/documents/notebook/notebookQueries';
// Notebooks tab of the project workspace: the notebooks filed in the project
// as a card grid, "New notebook" straight into it, and "Add existing" from
// the caller's own. A notebook opens in the notebook editor itself.
//
// A reader who may not use notebooks (plan, role, operator switch: the same
// answer the app gives everywhere else) still sees what is filed here, but
// is offered no way to make, add or open one — the editor would refuse it —
// and is told why once, above the grid.

import { AlertTriangle, BookOpen, BookPlus, Lock, NotebookPen, Plus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useMemo, useState } from 'react';
import {
    useCreateProjectNotebook, useProjectSection, type ProjectNotebook,
} from '@/api/queries/projectContent';
import { projectKeys } from '@/api/queries/projects';
import { DocumentPlaceProvider } from '@/pages/documents/editor/documentPlace';
import useTranslation from '@/hooks/useTranslation';
import { projectErrorText } from '../projectErrorText';
import SectionToolbar from '../SectionToolbar';
import EmptyState from '@/components/shared/EmptyState';
import { GhostButton, Notice, PrimaryButton, ViewerNote, SecondaryButton, Skeleton, WorkspaceColumn } from '../workspaceUi';
import NewItemDialog, { type NewItemValues } from './NewItemDialog';
import { backToLibrary } from './libraryOrigin';
import { NotebookPicker } from './pickers';
import ProjectNotebookCard from './ProjectNotebookCard';
import { useMarkSeenWhenOpen, useProjectUnread } from '../useProjectUnread';
import { canEditContent, canRemoveItem, type ContentTabProps } from './types';
import { useMemberNames, useRemoveFromProject } from './useContentActions';

const NotebookDetail = lazy(() => import('@/pages/documents/notebook/detail/NotebookDetail'));

/** One notebook, full width inside the project, with its own Back to the grid. */
function NotebookPane({ projectId, notebookId, currentUser, onBack }: {
    projectId: string; notebookId: string; currentUser: ContentTabProps['currentUser']; onBack: () => void;
}) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const unread = useProjectUnread(projectId);
    const detail = useNotebookDetail(notebookId);
    useMovedAway('notebook', notebookId, projectId, detail.isFetchedAfterMount ? detail.data?.notebook?.projectId : undefined);
    useMarkSeenWhenOpen(unread, detail.isSuccess && detail.data?.notebook?.id ? { type: 'notebook', id: notebookId } : null);
    const refresh = () => { qc.invalidateQueries({ queryKey: projectKeys.resources(projectId) }); };
    return (
        <div className="h-full min-h-0" data-testid="project-notebook-pane">
            <Suspense fallback={<div className="p-6 text-sm text-[var(--text-tertiary)]" role="status">{t('project_content.notebook_loading', 'Opening the notebook…')}</div>}>
                <DocumentPlaceProvider value="project"><NotebookDetail
                    key={notebookId}
                    notebookId={notebookId}
                    user={currentUser}
                    onBack={() => { refresh(); onBack(); }}
                    onListChanged={refresh}
                    // The notebook is already open inside its project.
                    onOpenProject={() => { refresh(); onBack(); }}
                /></DocumentPlaceProvider>
            </Suspense>
        </div>
    );
}

const GRID = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3';

function NotebookSkeletons() {
    const { t } = useTranslation();
    return <Skeleton rows={3} variant="cards" label={t('project_home.loading', 'Loading…')} testId="project-notebooks-loading" className={GRID} barClassName="!h-[132px]" />;
}

interface GridProps {
    notebooks: ProjectNotebook[];
    ownerName: (userId: string | null | undefined) => string;
    isUnread: (id: string) => boolean;
    mayRemove: (nb: ProjectNotebook) => boolean;
    removingId: string | null;
    onOpen: (nb: ProjectNotebook) => void;
    onRemove: (nb: ProjectNotebook) => void;
    openable: boolean;
}

function NotebookGrid({ notebooks, ownerName, isUnread, mayRemove, removingId, onOpen, onRemove, openable }: GridProps) {
    return (
        <div className={GRID} data-testid="project-notebooks-grid">
            {notebooks.map(nb => (
                <ProjectNotebookCard
                    key={nb.id}
                    notebook={nb}
                    ownerName={ownerName(nb.userId)}
                    editorName={nb.lastEditedBy ? ownerName(nb.lastEditedBy) : ''}
                    unread={isUnread(nb.id)}
                    canRemove={mayRemove(nb)}
                    removing={removingId === nb.id}
                    onOpen={() => onOpen(nb)}
                    onRemove={() => onRemove(nb)}
                    openable={openable}
                />
            ))}
        </div>
    );
}

function NotebooksBody({ status, onRetry, onCreate, grid }: {
    status: 'loading' | 'error' | 'ok'; onRetry: () => void; onCreate: (() => void) | null; grid: GridProps;
}) {
    const { t } = useTranslation();
    if (status === 'loading') return <NotebookSkeletons />;
    if (status === 'error') return <Notice tone="error" role="alert" icon={AlertTriangle} action={onRetry && <GhostButton onClick={onRetry}>{t('project_content.retry', 'Try again')}</GhostButton>}>{t('project_content.notebooks_error', 'The notebooks of this project could not be loaded.')}</Notice>;
    if (grid.notebooks.length === 0) {
        return (
            <EmptyState
                icon={<BookOpen className="w-10 h-10" />}
                title={t('project_content.notebooks_empty_title', 'No notebooks yet')}
                description={t('project_content.notebooks_empty_desc', 'A notebook gathers sources and notes around one question, with an AI that answers from those sources. Everyone in the project can read it; editors can write in it.')}
                action={onCreate ? { label: t('project_content.notebooks_new', 'New notebook'), onClick: onCreate } : undefined}
            />
        );
    }
    return <NotebookGrid {...grid} />;
}

function useNotebookCreate(projectId: string, onCreated: (nb: ProjectNotebook) => void) {
    const { t } = useTranslation();
    const create = useCreateProjectNotebook(projectId);
    const submit = (values: NewItemValues) => {
        create.mutate({ name: values.name, ...(values.description ? { description: values.description } : {}) }, { onSuccess: onCreated });
    };
    return { submit, busy: create.isPending, error: create.error ? projectErrorText(t, create.error) : null, reset: create.reset };
}

function NotebooksUnavailable() {
    const { t } = useTranslation();
    return (
        <Notice icon={Lock} testId="project-notebooks-unavailable">
            {t('project_content.notebooks_unavailable', 'Notebooks are not available to you: your plan or your role does not include them. You can see which notebooks are in this project, but you cannot open or add them. Ask an administrator if you need them.')}
        </Notice>
    );
}

function NotebookNotices({ notebooksEnabled, canEdit, archived }: { notebooksEnabled: boolean; canEdit: boolean; archived: boolean }) {
    const { t } = useTranslation();
    if (!notebooksEnabled) return <NotebooksUnavailable />;
    if (canEdit) return null;
    return <ViewerNote archived={archived}>{t('project_content.notebooks_viewer_note', 'You can read the notebooks in this project. Ask the owner for editor access to add or change them.')}</ViewerNote>;
}

function NotebooksList({ projectId, project, role, currentUser, onOpenSub, intent, notebooksEnabled = true }: ContentTabProps) {
    const { t } = useTranslation();
    const canEdit = canEditContent(role) && notebooksEnabled;
    const me = currentUser?.id || null;
    const [createOpen, setCreateOpen] = useState(() => canEdit && intent === 'create');
    const [search, setSearch] = useState('');
    const [pickerOpen, setPickerOpen] = useState(() => canEdit && intent === 'add');
    const section = useProjectSection<ProjectNotebook>(projectId, 'notebooks');
    const ownerName = useMemberNames(projectId, me);
    const unread = useProjectUnread(projectId);
    const removal = useRemoveFromProject(projectId, 'notebook');
    const items = removal.without(section.items);
    const open = (nb: ProjectNotebook) => onOpenSub(nb.id);
    const create = useNotebookCreate(projectId, (nb) => { setCreateOpen(false); open(nb); });
    const inProject = useMemo(() => new Set(items.map(n => n.id)), [items]);
    const openCreate = () => { create.reset(); setCreateOpen(true); };
    const query = search.trim().toLocaleLowerCase();
    const filtered = items.filter(n => `${n.name} ${n.description || ''}`.toLocaleLowerCase().includes(query));
    const noMatches = !!search.trim() && section.status === 'ok' && filtered.length === 0;

    const onRemove = (nb: ProjectNotebook) => removal.remove(nb.id, {
        message: t('project_home.removed_from_project', '"{name}" removed from the project', { name: nb.name }),
    });

    const extras = canEdit ? (
        <SecondaryButton icon={Plus} onClick={() => setPickerOpen(true)} testId="notebooks-add-existing">{t('project_content.add_existing', 'Add existing')}</SecondaryButton>
    ) : null;
    const primary = canEdit ? (
        <PrimaryButton icon={BookPlus} onClick={openCreate} testId="notebooks-new">{t('project_content.notebooks_new', 'New notebook')}</PrimaryButton>
    ) : null;

    return (
        <WorkspaceColumn testId="project-notebooks-tab">
            <SectionToolbar
                icon={NotebookPen}
                title={t('project_content.notebooks_title', 'Notebooks')}
                search={search} onSearch={setSearch} searchLabel={t('find.filter.notebooks', 'Filter notebooks')}
                count={section.status === 'ok' ? items.length : null}
                primary={primary} extras={extras}
            />
            <NotebookNotices notebooksEnabled={notebooksEnabled} canEdit={canEdit} archived={!!project?.archivedAt} />
            {noMatches ? <p className="text-sm text-[var(--text-secondary)]">{t('project_content.no_matches', 'Nothing matches your search.')}</p> : <NotebooksBody
                status={section.status} onRetry={section.refetch} onCreate={canEdit ? openCreate : null}
                grid={{
                    notebooks: filtered, ownerName, removingId: removal.pendingId, onOpen: open, onRemove,
                    isUnread: (id) => unread.isUnread('notebook', id),
                    mayRemove: (nb) => canRemoveItem(role, nb.userId, me),
                    openable: notebooksEnabled,
                }}
            />
            }
            {createOpen && (
                <NewItemDialog
                    open onClose={() => setCreateOpen(false)}
                    title={t('project_content.notebooks_new_title', 'New notebook')}
                    nameLabel={t('project_content.name', 'Name')}
                    namePlaceholder={t('project_content.notebooks_name_placeholder', 'For example: Market research')}
                    submitLabel={t('project_content.create_and_open', 'Create and open')}
                    withDescription
                    busy={create.busy} error={create.error} onSubmit={create.submit}
                />
            )}
            {pickerOpen && <NotebookPicker projectId={projectId} open onClose={() => setPickerOpen(false)} inProject={inProject} />}
        </WorkspaceColumn>
    );
}

export default function NotebooksTab(props: ContentTabProps) {
    // A notebook is opened inside the project, as a document is: `sub` is its id.
    if (props.sub && props.notebooksEnabled !== false) {
        return <NotebookPane projectId={props.projectId} notebookId={props.sub} currentUser={props.currentUser} onBack={() => backToLibrary(props)} />;
    }
    return <NotebooksList {...props} />;
}
