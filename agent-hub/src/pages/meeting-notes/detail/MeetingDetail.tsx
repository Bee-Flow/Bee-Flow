import React from 'react';
import { X } from 'lucide-react';
import { IconButton } from '@/ui/IconButton';
import { ItemPage } from '@/ui/PageTemplates';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import AssistantSidebar from './AssistantSidebar';
import AudioUnavailable, { AudioNotBackedUp } from './AudioUnavailable';
import MeetingHomeControl from './MeetingHomeControl';
import MeetingMetaLine from './MeetingMetaLine';
import MeetingPageHeader from './MeetingPageHeader';
import { DetailSkeleton, MeetingLoadError, MeetingProcessingBody, RegenerateOfferBanner } from './MeetingStatusViews';
import MeetingVisibility from './MeetingVisibility';
import NotesStylesDrawer from './NotesStylesDrawer';
import MeetingSideColumn from './MeetingSideColumn';
import SpeakerEditor from './SpeakerEditor';
import SummaryActionsLayout from './SummaryActionsLayout';
import TagRow from './TagRow';
import TemplateEditor from './TemplateEditor';
import { TABS, type MeetingTab } from './meetingTabs';
import { tabOf, useMomentPlayer } from './useMomentPlayer';
import { regenerateArgForNote } from './regenerateArg';
import useActionItemTasks, { useActionItemsFollowTasks } from './useActionItemTasks';
import useMeetingCommands from './useMeetingCommands';
import useMeetingEdits from './useMeetingEdits';
import useMeetingPaneState from './useMeetingPaneState';
import useMeetingUsage, { useProcessingSettled } from './useMeetingUsage';
import WaveformPlayer from './WaveformPlayer';
import MakeTasksFlow from './MakeTasksFlow';
import type { HomeOverlay } from '@/components/projects/frame/ItemHomeControl';
import DangerZone from '@/components/shared/DangerZone';
import Modal from '@/components/shared/Modal';
import { toast } from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import { kindLabelFor } from '@/components/shared/UsedByTab';
import { useProjectQuery } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { projectRoutePath } from '@/utils/projectRoutes';
import useMediaQuery from '../hooks/useMediaQuery';
import useTranscription from '../hooks/useTranscription';
import * as api from '@/api/transcriptionsApi';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { ApiError, MeetingNote, MeetingRowPatch } from './meetingDetailTypes';

/**
 * One meeting's page (redesign 5.6, increment 6): an ItemPage with the header
 * "Meetings / <title>" (home chip, Ask Bee, Share, one menu), the meta line
 * with the tags, and three tabs:
 *
 *   Notes       summary and decisions on the left, action items on the right
 *               with one "Add to tasks"; never opens with statistics or an
 *               audio warning. A timestamp clicked here opens the player
 *               above the notes and plays from there, staying on Notes
 *   Transcript  speakers and timestamps (click a line to play from there),
 *               with the meeting statistics folded at the bottom
 *   Recording   the player, or why there is no audio
 *
 * Ask Bee is the right panel (a sheet on narrow screens) with this meeting as
 * its source. Delete is in the menu and asks in a dialog, with what still uses
 * the meeting. Also mounted inside a project (MeetingsTab), with the same props.
 */

/** All state and handlers of the open meeting note. */
interface UseMeetingDetailArgs {
    id: string | null;
    currentUserName: string;
    onChanged: (id: string, patch: MeetingRowPatch) => void;
    onDeleted: (id: string) => void;
}

function useMeetingDetail({ id, currentUserName, onChanged, onDeleted }: UseMeetingDetailArgs) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const { data, loading, error, refresh, setLocal } = useTranscription(id);
    const usage = useMeetingUsage(data?.id);
    useProcessingSettled(data, onChanged, usage.refetch);
    const commands = useMeetingCommands({
        data, setLocal, refresh, onChanged, onDeleted, confirm, t, uncheckedKinds: usage.uncheckedKinds,
        onTagsMayHaveChanged: usage.refetch,
    });
    const { setBusy, setRegenerating } = commands;
    const panes = useMeetingPaneState(id, data, currentUserName, () => { setBusy(false); setRegenerating(false); });
    const edits = useMeetingEdits({
        data, setLocal, refresh, onChanged,
        offerRegenerate: () => panes.setRegenerateOffer(true),
        notifyDestinationNotSaved: () => toast.error(t('meetings.destination_not_saved', 'That worked, but the note could not be updated. Refresh and try again.')),
        notifyNoteNotSaved: () => toast.error(t('meetings.line_not_saved', 'The note could not be updated.')),
        onTagsSaved: usage.refetch,
    });
    // No audio and nothing to recover it from: Re-transcribe would lead straight to a dead end.
    const audioGone = !!data?.audio && data.audio.available === false && !data.audio.recoverable;
    return { t, confirmDialog, data, loading, error, refresh, setLocal, usage, commands, panes, edits, audioGone };
}

type MeetingDetailState = ReturnType<typeof useMeetingDetail>;

interface MeetingDetailProps {
    id: string | null;
    currentUserId?: string | null;
    currentUserName: string;
    /** Back to the list: the "Meetings" crumb. */
    onBack: (() => void) | undefined;
    onChanged: (id: string, patch: MeetingRowPatch) => void;
    onDeleted: (id: string) => void;
    onOpenNote: (id: string) => void;
    onNavigate?: ((href: string) => void) | null;
    /** Where "Add to tasks" goes when the host decides (a project's own dialog); else the owner gets MakeTasksFlow. */
    onMakeTasks?: (() => void) | null;
    /** The neighbouring meetings of the list the page came from: newer / older in the header. */
    neighbours?: { newer: (() => void) | null; older: (() => void) | null } | null;
}

/** The dialogs and panels a meeting page can open, one state each. */
function useOverlays() {
    const [tasksOpen, setTasksOpen] = React.useState(false);
    const [deleting, setDeleting] = React.useState(false);
    const [stylesOpen, setStylesOpen] = React.useState(false);
    // The home chip's dialogs: who can open the meeting, and its move (also "Move to project…" in the menu).
    const [home, setHome] = React.useState<HomeOverlay>(null);
    return { tasksOpen, setTasksOpen, deleting, setDeleting, stylesOpen, setStylesOpen, home, setHome };
}

export default function MeetingDetail({ id, currentUserId, currentUserName, onBack, onChanged, onDeleted, onOpenNote, onNavigate = null, onMakeTasks = null, neighbours = null }: MeetingDetailProps) {
    const m = useMeetingDetail({ id, currentUserName, onChanged, onDeleted });
    const { t, confirmDialog, data, loading, error, refresh, setLocal, usage, commands, panes, edits, audioGone } = m;
    const narrow = useMediaQuery('(max-width: 1023px)');
    const overlays = useOverlays();
    const projectId = typeof data?.projectId === 'string' && data.projectId ? data.projectId : null;
    const project = useProjectQuery(projectId);
    const taskLinks = useActionItemTasks(projectId, data?.id ?? null);
    const followTasks = useActionItemsFollowTasks(projectId, data, taskLinks); // an item that is "In tasks" follows its task
    // The length the player knows once the audio loaded: the meta line follows it, not the stored estimate.
    const [played, setPlayed] = React.useState<{ id: string; seconds: number } | null>(null);
    const onDuration = React.useCallback((seconds: number) => {
        if (id) setPlayed((p) => (p?.id === id && p.seconds === seconds ? p : { id, seconds }));
    }, [id]);
    const moments = useMomentPlayer(data, panes);

    if (loading && !data) return <DetailSkeleton t={t} />;
    if (error && !data) return <MeetingLoadError t={t} error={error as ApiError} onRetry={refresh} />;
    if (!data) return null;

    const isOwner = data.isOwner !== false;
    const projectName = (project.data as { name?: string } | undefined)?.name || t('meetings_page.project', 'Project');
    const home = (
        <MeetingHomeControl
            meeting={data} projectName={projectName} viewer={{ id: currentUserId, name: currentUserName }}
            overlay={overlays.home} onOverlayChange={overlays.setHome}
            setLocal={setLocal} onRowChanged={onChanged} refresh={refresh}
        />
    );
    const tab = tabOf(panes.tab);

    const { notesPlayer, seek, onPlayerReady } = moments;

    const header = (
        <>
            <MeetingPageHeader
                meeting={data}
                home={home}
                onBack={onBack}
                onMove={isOwner ? () => overlays.setHome('move') : undefined}
                share={projectId ? null : <MeetingVisibility meeting={data} canManage={isOwner} onChange={({ isPublished, sharedGroups, sharedWith, sharedWithPeople }) => {
                    const people = sharedWith ? { sharedWith, sharedWithPeople } : {};
                    setLocal((p) => ({ ...p, isPublished, sharedGroups, ...people }));
                    onChanged?.(data.id, { isPublished, sharedGroups });
                }} />}
                onToggleChat={data.status === 'processing' || data.status === 'failed' ? undefined : () => panes.setChatOpen((o) => !o)}
                chatVisible={panes.chatOpen}
                onRename={edits.handleRename}
                onRegenerate={isOwner && data.status !== 'processing' ? () => { void commands.handleRegenerateSummary(regenerateArgForNote(data.summaryTemplateId, panes.templates.templates)); } : undefined}
                onNotesStyle={data.status === 'processing' || data.status === 'failed' ? undefined : () => overlays.setStylesOpen(true)}
                onExport={data.status === 'completed' || !data.status ? (fmt) => { void commands.handleExport(fmt); } : undefined}
                onCopyTranscript={data.status === 'processing' || data.status === 'failed' ? undefined : () => { void commands.handleCopyTranscript(); }}
                onEditSpeakers={isOwner && data.status !== 'processing' ? () => panes.setSpeakerEditorOpen(true) : undefined}
                // Owner-only, like the server (403 'Only the owner can reprocess').
                onReprocess={isOwner && data.status !== 'processing' ? () => { void commands.handleReprocess(); } : undefined}
                onDelete={isOwner ? () => overlays.setDeleting(true) : undefined}
                busy={commands.busy}
                audioGone={audioGone}
                onNewer={neighbours?.newer}
                onOlder={neighbours?.older}
            />
            <MeetingMetaLine
                meeting={data}
                durationSeconds={played && played.id === data.id ? played.seconds : undefined}
                tags={<TagRow tags={data.tags || []} canEdit={isOwner} onAddTag={edits.handleAddTag} onRemoveTag={edits.handleRemoveTag} busy={commands.busy} />}
                // From the start, wherever you are: on Notes the compact player opens above the notes.
                onPlay={() => seek(0)}
                onShowRecording={() => panes.setTab(TABS.RECORDING)}
            />
        </>
    );

    const processing = data.status === 'processing' || data.status === 'failed';
    const assistant = !processing && panes.chatOpen ? <AssistantSidebar meeting={data} open onClose={() => panes.setChatOpen(false)} /> : null;

    return (
        <>
            <ItemPage
                header={header}
                tabs={processing ? undefined : (
                    <Tabs<MeetingTab>
                        idPrefix={`meeting-${data.id}`}
                        label={t('meetings_page.sections', 'Parts of this meeting')}
                        value={tab}
                        onChange={(next) => panes.setTab(next)}
                        items={[
                            { id: TABS.NOTES, label: t('meetings_page.tab_notes', 'Notes') },
                            { id: TABS.TRANSCRIPT, label: t('meetings_page.tab_transcript', 'Transcript') },
                            { id: TABS.INSIGHTS, label: t('meetings_v2.tab_insights', 'Insights') },
                            { id: TABS.RECORDING, label: t('meetings_page.tab_recording', 'Recording') },
                        ]}
                    />
                )}
                aside={narrow ? undefined : assistant}
            >
                {processing ? (
                    <MeetingProcessingView m={m} isOwner={isOwner} />
                ) : (
                    <div role="tabpanel" id={tabPanelId(`meeting-${data.id}`, tab)} aria-labelledby={tabId(`meeting-${data.id}`, tab)} className="flex flex-col gap-6">
                        {panes.regenerateOffer && (
                            <RegenerateOfferBanner
                                t={t}
                                regenerating={commands.regenerating}
                                // With the template that wrote the summary that is there now: the banner is about the new NAMES.
                                onRegenerate={async () => {
                                    panes.setRegenerateOffer(false);
                                    await commands.handleRegenerateSummary(regenerateArgForNote(data.summaryTemplateId, panes.templates.templates));
                                }}
                                onDismiss={() => panes.setRegenerateOffer(false)}
                            />
                        )}
                        {(tab !== TABS.NOTES || notesPlayer) && (
                            <RecordingSlot data={data} full={tab === TABS.RECORDING} refresh={refresh} onReady={onPlayerReady} onDuration={onDuration} panes={panes}
                                onClose={tab === TABS.NOTES ? moments.closeNotesPlayer : undefined} />
                        )}
                        {tab !== TABS.RECORDING && (
                            <SummaryActionsLayout
                                meeting={followTasks.meeting || data}
                                tab={tab}
                                onSeek={seek}
                                onEditSpeakers={isOwner ? () => panes.setSpeakerEditorOpen(true) : undefined}
                                // Owner-only like every other write here: the PATCH is owner-scoped.
                                onToggleActionItem={isOwner ? async (itemKey) => { if (!followTasks.toggleTask(itemKey)) await edits.handleToggleActionItem(itemKey); } : undefined}
                                onEditActionItem={isOwner ? edits.handleEditActionItem : undefined}
                                // Owner-only, and not drawn at all without it: a destination names something in the owner's own workspace.
                                onSetActionDestination={isOwner ? edits.handleSetActionDestination : undefined}
                                onAddLineAction={isOwner ? edits.handleAddLineAction : undefined}
                                onAddLineDecision={isOwner ? edits.handleAddLineDecision : undefined}
                                onRegenerateSummary={isOwner ? commands.handleRegenerateSummary : undefined}
                                regenerating={commands.regenerating}
                                templates={panes.templates.templates}
                                onNewTemplate={isOwner ? panes.templates.openNewTemplate : undefined}
                                onEditTemplate={isOwner ? panes.templates.openEditTemplate : undefined}
                                viewerName={currentUserName}
                                perPersonInsights={data.perPersonInsights !== false}
                                usage={usage.usage}
                                usageError={usage.usageError}
                                usageUnchecked={usage.uncheckedKinds}
                                currentUserId={currentUserId}
                                onNavigate={onNavigate}
                                onMakeTasks={onMakeTasks || (isOwner && currentUserId ? () => overlays.setTasksOpen(true) : undefined)}
                                taskLinks={taskLinks}
                                taskHref={projectId ? (taskId) => projectRoutePath(projectId, 'tasks', taskId) : undefined}
                                onOpenTask={projectId && onNavigate ? (taskId) => onNavigate(`projects/${projectId}/tasks/${taskId}`) : undefined}
                                side={tab === TABS.NOTES ? (
                                    // People, at a glance, what uses this meeting (the rows the delete dialog warns with), the series.
                                    <MeetingSideColumn
                                        meeting={data} perPersonInsights={data.perPersonInsights !== false}
                                        onShowInsights={() => panes.setTab(TABS.INSIGHTS)}
                                        onEditSpeakers={isOwner ? () => panes.setSpeakerEditorOpen(true) : undefined}
                                        usage={usage.usage} usageUnchecked={usage.uncheckedKinds} usageError={usage.usageError}
                                        currentUserId={currentUserId} onNavigate={onNavigate}
                                        seriesPrevious={panes.seriesPrevious} onOpenNote={onOpenNote}
                                    />
                                ) : null}
                            />
                        )}
                    </div>
                )}
            </ItemPage>
            {narrow && assistant && (
                <Modal open onClose={() => panes.setChatOpen(false)} variant="bare" placement="bottom" size="auto" zIndex={40} label={t('meetings_page.ask_bee', 'Ask Bee')}>
                    <div className="h-[80vh]">{assistant}</div>
                </Modal>
            )}
            <MeetingOverlays m={m} overlays={overlays} currentUserId={currentUserId} currentUserName={currentUserName} onNavigate={onNavigate} onChanged={onChanged} />
            {confirmDialog}
        </>
    );
}

/**
 * The player, one instance on every tab so a jump keeps playing: the full timeline (speaker rows, chapters) and
 * the audio notices on Recording, a compact one that stays in view while you read on the other tabs (on Notes
 * with a close button: it opened for one moment). Without audio only Recording says why.
 */
function RecordingSlot({ data, full, refresh, onReady, onDuration, panes, onClose }: {
    data: MeetingNote; full: boolean; refresh: () => Promise<void>;
    onReady: (handle: { seek: (sec: number) => void }) => void; onDuration: (seconds: number) => void;
    panes: MeetingDetailState['panes'];
    onClose?: () => void;
}) {
    const { t } = useTranslation();
    if (data.audio && data.audio.available === false) {
        return full ? <AudioUnavailable audio={data.audio} onRetry={refresh} /> : null;
    }
    return (
        <div className={full ? 'flex flex-col gap-3' : 'sticky top-0 z-10 -mt-2 flex items-start gap-2 bg-[var(--ui-bg-surface)] pb-2 pt-2'} data-testid="meeting-player-slot" data-compact={full ? undefined : 'true'}>
            <div className="min-w-0 flex-1">
                <WaveformPlayer
                    audioSrc={api.audioUrl(data.id)}
                    onReady={onReady}
                    onDuration={onDuration}
                    markers={panes.player.timelineMarkers}
                    mentionMarkers={panes.player.mentionMarkers}
                    {...timelineOf(data, full)}
                    durationSeconds={data.durationSeconds || 0}
                />
            </div>
            {onClose && <IconButton icon={X} label={t('meetings_v2.close_player', 'Close the player')} onClick={onClose} size="sm" />}
            {full && notBackedUp(data) && <AudioNotBackedUp downloadUrl={api.audioDownloadUrl(data.id)} />}
        </div>
    );
}

/** The audio lives on this server only, while storage for a copy is configured: say so, with a download. */
const notBackedUp = (data: MeetingNote) => !!(data.audio?.localOnly && data.audio?.storageConfigured);

const NO_TIMELINE = { segments: [], speakers: [], chapters: [] };

/** The speaker rows and chapters of the full player; the compact one shows the waveform and the markers only. */
function timelineOf(data: MeetingNote, full: boolean) {
    if (!full) return NO_TIMELINE;
    return { segments: data.segments || [], speakers: data.speakers || [], chapters: data.chapters || [] };
}

/** The speaker and template editors, notes styles, Add to tasks, and the delete dialog. */
function MeetingOverlays({ m, overlays, currentUserId, currentUserName, onNavigate, onChanged }: {
    m: MeetingDetailState; overlays: ReturnType<typeof useOverlays>;
    currentUserId?: string | null; currentUserName: string; onNavigate: ((href: string) => void) | null;
    onChanged: (id: string, patch: MeetingRowPatch) => void;
}) {
    const { t, data, panes, edits, setLocal, usage, commands } = m;
    if (!data) return null;
    const tpl = panes.templates;
    return (
        <>
            <SpeakerEditor
                open={panes.speakerEditorOpen}
                onClose={() => panes.setSpeakerEditorOpen(false)}
                meeting={data}
                onSave={edits.handleSpeakerEditSave}
                onAutoDetect={edits.handleReidentifySpeakers}
            />
            <TemplateEditor
                open={tpl.templateEditorOpen}
                onClose={() => tpl.setTemplateEditorOpen(false)}
                initial={tpl.editingTemplate}
                builtins={tpl.templates?.builtins || []}
                canManageOrg={!!tpl.templates?.canManageOrg}
                onSaved={tpl.reloadTemplates}
                onDeleted={tpl.reloadTemplates}
            />
            {overlays.stylesOpen && <NotesStylesDrawer open onClose={() => overlays.setStylesOpen(false)} />}
            {overlays.tasksOpen && currentUserId && (
                <MakeTasksFlow meeting={data} currentUser={{ id: currentUserId, name: currentUserName }} onClose={() => overlays.setTasksOpen(false)}
                    onFiled={(projectId) => { setLocal((p) => ({ ...p, projectId })); onChanged?.(data.id, { projectId }); }} />
            )}
            {overlays.deleting && (
                <Modal open onClose={() => overlays.setDeleting(false)} title={t('meetings_page.delete_title', 'Delete this meeting?')} size="sm">
                    <MeetingDangerZone
                        t={t} data={data} usage={usage.usage} uncheckedKinds={usage.uncheckedKinds}
                        onDelete={commands.handleDelete} currentUserId={currentUserId} onNavigate={onNavigate}
                        onCancel={() => overlays.setDeleting(false)}
                    />
                </Modal>
            )}
        </>
    );
}

/** The shared danger zone for this note, armed at once inside the delete dialog, with the "could not check" notice. */
function MeetingDangerZone({ t, data, usage, uncheckedKinds, onDelete, currentUserId, onNavigate, onCancel }: {
    t: TranslateFn; data: MeetingNote; usage: MeetingDetailState['usage']['usage']; uncheckedKinds: string[];
    onDelete: (confirmedBreaking: boolean) => unknown; currentUserId?: string | null; onNavigate: ((href: string) => void) | null; onCancel: () => void;
}) {
    return (
        <DangerZone
            entityName={data?.title || ''}
            usage={usage}
            onDelete={onDelete}
            kindLabel={t('usage.kind_meeting', 'meeting note')}
            currentUserId={currentUserId}
            onNavigate={onNavigate}
            requireName={uncheckedKinds.length > 0}
            defaultArmed
            onCancel={onCancel}
            className="mt-0 pt-0 border-t-0"
            notice={uncheckedKinds.length > 0 ? (
                <p className="text-xs [color:var(--warning)]!" data-testid="meeting-delete-unchecked">
                    {t('meetings.delete_unchecked', 'Some of what could use this meeting could not be checked ({kinds}), so this list may be incomplete.', {
                        kinds: uncheckedKinds.map((k) => kindLabelFor(t, k, 2)).join(', '),
                    })}
                </p>
            ) : null}
        />
    );
}

/** A note that is still transcribing, or failed: what is happening, and Retry for the owner. */
function MeetingProcessingView({ m, isOwner }: { m: MeetingDetailState; isOwner: boolean }) {
    const { t, data, commands, audioGone } = m;
    if (!data) return null;
    const failed = data.status === 'failed';
    return (
        <div className="mx-auto mt-4 flex max-w-xl flex-col items-center gap-3 rounded-[var(--ui-radius-xl)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-8 py-12 text-center" data-testid="meeting-status-card">
            <MeetingProcessingBody
                t={t} failed={failed} audioGone={audioGone} canRetry={isOwner} busy={commands.busy}
                reason={failed ? String(data.failureReason || data.summary || '').trim() : ''}
                onRetry={commands.handleReprocess}
            />
        </div>
    );
}
