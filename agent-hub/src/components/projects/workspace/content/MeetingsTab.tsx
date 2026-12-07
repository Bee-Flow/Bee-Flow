// Meetings tab of the project workspace: the meeting notes filed in the
// project, "Record or upload" (the app's capture modal; the finished meeting
// is filed here), "Add existing" from the caller's own recordings, and one
// meeting opened in place (sub = meeting id).

import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FolderInput, Loader2, Mic } from 'lucide-react';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useProjectSection, type ProjectMeeting } from '@/api/queries/projectContent';
import { projectKeys } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { lazy } from '@/utils/lazyWithReload';
import MeetingTasksDialog from '../tasks/MeetingTasksDialog';
import EmptyState from '@/components/shared/EmptyState';
import { toast } from '@/components/shared/Toast';
import { GhostButton, LoadingRow, Notice, PrimaryButton, ViewerNote, SecondaryButton, WorkspaceColumn } from '../workspaceUi';
import SectionToolbar from '../SectionToolbar';
import { formatMeetingDuration, meetingStatusLabel } from './labels';
import { MoveOutDialog } from '../../frame/MoveHomeDialogs';
import ProjectItemRows, { type RowItem } from '../../frame/ProjectItemRows';
import { useItemPin, type ItemPin } from '../../frame/useItemPin';
import { MeetingPicker } from './pickers';
import { canEditContent, canRemoveItem, type ContentTabProps } from './types';
import { useMemberNames } from './useContentActions';
import useProjectMeetingCapture, { type ProjectMeetingCapture } from './useProjectMeetingCapture';

const MeetingDetail = lazy(() => import('@/pages/meeting-notes/detail/MeetingDetail'));

function MeetingPane({ projectId, meetingId, currentUser, onOpenSub, onNavigate, canMakeTasks, onOpenTab }: {
    projectId: string; meetingId: string; currentUser: ContentTabProps['currentUser'];
    onOpenSub: ContentTabProps['onOpenSub']; onNavigate: ContentTabProps['onNavigate'];
    /** Editors of the project may turn the action items into tasks, whoever recorded the meeting. */
    canMakeTasks: boolean; onOpenTab: ContentTabProps['onOpenTab'];
}) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const [tasksOpen, setTasksOpen] = useState(false);
    const refresh = () => { qc.invalidateQueries({ queryKey: projectKeys.resources(projectId) }); };
    return (
        <div className="h-full min-h-0 flex flex-col" data-testid="project-meeting-pane">
            {tasksOpen && (
                <MeetingTasksDialog projectId={projectId} currentUser={currentUser} meetingId={meetingId} onClose={() => setTasksOpen(false)}
                    onCreated={() => onOpenTab?.('tasks')} />
            )}
            <div className="flex-1 min-h-0">
            <Suspense fallback={<LoadingRow centered label={t('project_content.meeting_loading', 'Opening the meeting…')} />}>
                <MeetingDetail
                    key={meetingId}
                    id={meetingId}
                    currentUserId={currentUser?.id || null}
                    currentUserName={currentUser?.name || ''}
                    onBack={() => onOpenSub(null)}
                    onChanged={refresh}
                    onDeleted={() => { refresh(); onOpenSub(null); }}
                    onOpenNote={(id: string) => onOpenSub(id)}
                    onNavigate={onNavigate}
                    // "Make tasks (n)" sits in the Action items header; every editor of the project may use it.
                    onMakeTasks={canMakeTasks ? () => setTasksOpen(true) : null}
                />
            </Suspense>
            </div>
        </div>
    );
}

/** While an armed capture is transcribed or filed, and when filing failed. */
function CaptureNotice({ capture }: { capture: ProjectMeetingCapture }) {
    const { t } = useTranslation();
    if (capture.error) {
        return (
            <div role="alert" className="flex items-start gap-2 px-3 py-2.5 rounded-lg text-sm bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                <span className="flex-1">{capture.error}</span>
                <button type="button" onClick={capture.dismissError} className="text-xs font-medium text-[var(--accent-primary)] hover:underline">
                    {t('project_content.dismiss', 'Dismiss')}
                </button>
            </div>
        );
    }
    if (!capture.uploading && !capture.filing) return null;
    return (
        <div role="status" className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm bg-[var(--bg-secondary)] text-[var(--text-secondary)]" data-testid="meeting-capture-status">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--kind-meet)]" aria-hidden="true" />
            {capture.filing
                ? t('project_content.meeting_filing', 'Adding the meeting to this project…')
                : t('project_content.meeting_transcribing', 'Transcribing your recording. It appears here when it is ready; you can keep working meanwhile.')}
        </div>
    );
}

/** A meeting as the standard row: kind, length, action items, who recorded it, when. */
function useMeetingRows(meetings: ProjectMeeting[], ownerName: (id: string | null | undefined) => string, mayMove: (m: ProjectMeeting) => boolean): RowItem[] {
    const { t } = useTranslation();
    return meetings.map((m) => ({
        id: m.id,
        kind: 'meeting',
        title: m.title || t('project_content.meeting_untitled', 'Untitled meeting'),
        details: [
            meetingStatusLabel(t, m.status),
            formatMeetingDuration(m.durationSeconds),
            typeof m.actionItemCount === 'number' && m.actionItemCount > 0
                ? t('project_frame.row.action_items', '{count} action items', { count: m.actionItemCount }) : '',
            ownerName(m.userId),
        ].filter(Boolean),
        at: m.createdAt || null,
        movable: mayMove(m),
    }));
}

function MeetingsBody({ status, rows, searching, onRetry, onCapture, onOpen, onMoveOut, pin }: {
    status: 'loading' | 'error' | 'ok'; rows: RowItem[]; searching: boolean; onRetry: () => void; onCapture: (() => void) | null;
    onOpen: (row: RowItem) => void; onMoveOut: (row: RowItem) => void; pin: ItemPin;
}) {
    const { t } = useTranslation();
    if (searching && status === 'ok' && rows.length === 0) return <p className="text-sm text-[var(--text-secondary)]">{t('project_content.no_matches', 'Nothing matches your search.')}</p>;
    if (status === 'error') return <Notice tone="error" role="alert" icon={AlertTriangle} action={onRetry && <GhostButton onClick={onRetry}>{t('project_content.retry', 'Try again')}</GhostButton>}>{t('project_content.meetings_error', 'The meetings of this project could not be loaded.')}</Notice>;
    if (status === 'loading') return <LoadingRow label={t('project_home.loading', 'Loading…')} />;
    if (rows.length === 0) {
        return (
            <EmptyState
                icon={<Mic className="w-10 h-10" />}
                title={t('project_content.meetings_empty_title', 'No meetings yet')}
                description={t('project_content.meetings_empty_desc', 'Record or upload a meeting and its transcript, summary and action items land here. Every member can read them; only the person who recorded a meeting can change it.')}
                action={onCapture ? { label: t('project_frame.add.meeting', 'New meeting'), onClick: onCapture } : undefined}
            />
        );
    }
    return <ProjectItemRows items={rows} kindLabel={() => t('project_home.recent.meeting', 'Meeting')} onOpen={onOpen} onMoveOut={onMoveOut} pin={pin} testId="project-meetings" />;
}

function MeetingsList({ projectId, project, role, currentUser, onOpenSub, intent, capture }: ContentTabProps & { capture: ProjectMeetingCapture }) {
    const { t } = useTranslation();
    const canEdit = canEditContent(role);
    const me = currentUser?.id || null;
    const [search, setSearch] = useState('');
    const [pickerOpen, setPickerOpen] = useState(() => canEdit && intent === 'add');
    const [movingOut, setMovingOut] = useState<RowItem | null>(null);
    const section = useProjectSection<ProjectMeeting>(projectId, 'meetings');
    const ownerName = useMemberNames(projectId, me);
    const pin = useItemPin(projectId, role);
    const items = section.items;
    useStartFromIntent(canEdit && intent === 'capture', capture.start);
    const inProject = useMemo(() => new Set(items.map(m => m.id)), [items]);
    const needle = search.trim().toLocaleLowerCase();
    const rows = useMeetingRows(items.filter(m => (m.title || '').toLocaleLowerCase().includes(needle)), ownerName, (m) => canRemoveItem(role, m.userId, me));

    // Moved out by the project's owner, a colleague's meeting goes back to that colleague.
    const ownerOf = (id: string) => {
        const owner = items.find((m) => m.id === id)?.userId;
        return owner && owner !== me ? { name: ownerName(owner) } : undefined;
    };

    const extras = canEdit ? (
        <SecondaryButton icon={FolderInput} onClick={() => setPickerOpen(true)} testId="meetings-add-existing">{t('project_frame.move.existing_meeting', 'Move an existing meeting here')}</SecondaryButton>
    ) : null;
    const primary = canEdit ? (
        <PrimaryButton icon={Mic} onClick={capture.start} disabled={capture.uploading || capture.filing} testId="meetings-capture">{t('project_frame.add.meeting', 'New meeting')}</PrimaryButton>
    ) : null;

    return (
        <WorkspaceColumn testId="project-meetings-tab">
            <SectionToolbar
                kind="meeting"
                title={t('project_content.meetings_title', 'Meetings')}
                search={search} onSearch={setSearch} searchLabel={t('find.filter.meetings', 'Filter meetings')}
                count={null}
                primary={primary} extras={extras}
            />
            {!canEdit && <ViewerNote archived={!!project?.archivedAt}>{t('project_content.meetings_viewer_note', 'You can read the meeting notes in this project. Ask the owner to make you an editor to add meetings.')}</ViewerNote>}
            <CaptureNotice capture={capture} />
            <MeetingsBody status={section.status} rows={rows} searching={!!needle && items.length > 0} onRetry={section.refetch}
                onCapture={canEdit ? capture.start : null} onOpen={(row) => onOpenSub(row.id)} onMoveOut={setMovingOut} pin={pin} />
            {pickerOpen && <MeetingPicker projectId={projectId} open onClose={() => setPickerOpen(false)} inProject={inProject} />}
            {movingOut && (
                <MoveOutDialog projectId={projectId} projectName={project.name} kind="meeting" id={movingOut.id} name={movingOut.title}
                    owner={ownerOf(movingOut.id)} namedReaders="unknown" onClose={() => setMovingOut(null)} />
            )}
        </WorkspaceColumn>
    );
}

/** Open the recorder once, as the tab opens, when the shell asked for it. */
function useStartFromIntent(wanted: boolean, start: () => void) {
    const done = useRef(false);
    useEffect(() => {
        if (!wanted || done.current) return;
        done.current = true;
        start();
    }, [wanted, start]);
}

export default function MeetingsTab(props: ContentTabProps) {
    const { t } = useTranslation();
    const { sub, onOpenSub } = props;
    // The capture is claimed here, above both views, so a meeting that
    // finishes while another one is open is still filed at once. It only
    // takes the member to the new meeting when they are on the list.
    const subRef = useRef(sub);
    useEffect(() => { subRef.current = sub; }, [sub]);
    const capture = useProjectMeetingCapture(props.projectId, (id) => {
        if (subRef.current) toast.success(t('project_content.meeting_filed', 'Your meeting was added to this project.'));
        else onOpenSub(id);
    });
    if (sub) {
        return (
            <MeetingPane projectId={props.projectId} meetingId={sub} currentUser={props.currentUser} onOpenSub={onOpenSub} onNavigate={props.onNavigate}
                canMakeTasks={canEditContent(props.role)} onOpenTab={props.onOpenTab} />
        );
    }
    return <MeetingsList {...props} capture={capture} />;
}
