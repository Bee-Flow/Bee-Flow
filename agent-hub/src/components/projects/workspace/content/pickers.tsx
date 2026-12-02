// The four "add existing" pickers: the caller's own documents, notebooks and
// meetings, and the knowledge bases they may read. Each one only feeds
// ItemPickerDialog; filing goes through PUT /api/projects/:id/resources, whose
// refusal (not yours, not readable, other organisation) lands on the row.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMyDocumentPages, useMyMeetingsQuery, useMyNotebookPages, useReadableKnowledgeBasesQuery, type PagedQuery } from '@/api/queries/projectPickers';
import { useAttachResource, useProjectsQuery } from '@/api/queries/projects';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import ItemPickerDialog, { type ItemPickerDialogProps, type PickerItem } from './ItemPickerDialog';
import { docTypeLabel, formatMeetingDuration } from './labels';

export interface PickerProps {
    projectId: string;
    open: boolean;
    onClose: () => void;
    /** Ids already filed in this project. */
    inProject: ReadonlySet<string>;
}

/** The project it is in, by name when the reader can see that project. */
function elsewhereText(t: TranslateFn, name: string | undefined): string {
    return name
        ? t('documents_library.picker.in_project', 'In the project {project}', { project: name })
        : t('documents_library.picker.elsewhere', 'In another project');
}

/** An item another project holds says so, and what moving it here does there: it has one home. */
function useElsewhere(projectId: string) {
    const { t } = useTranslation();
    const { data: projects } = useProjectsQuery('workspace');
    return useCallback((otherProjectId: string | null | undefined): Pick<PickerItem, 'meta' | 'confirm'> => (otherProjectId && otherProjectId !== projectId
        ? {
            meta: elsewhereText(t, projects?.find((p) => p.id === otherProjectId)?.name),
            confirm: t('documents_library.picker.elsewhere_confirm', 'It is in another project now. Moving it here takes it out of there: people who are only in that project can no longer open it.'),
        } : {}), [projectId, projects, t]);
}

/** A list the server searches and pages, as the picker dialog takes it. */
function pagedList(query: PagedQuery<unknown>, onQuery: (q: string) => void): NonNullable<ItemPickerDialogProps['server']> {
    return { onQuery, hasMore: query.hasNextPage, loadingMore: query.isFetchingNextPage, onMore: () => { void query.fetchNextPage(); } };
}

const SEARCH_DEBOUNCE_MS = 250;

function useDebounced(value: string): string {
    const [settled, setSettled] = useState(value);
    useEffect(() => {
        const timer = setTimeout(() => setSettled(value), SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [value]);
    return settled;
}

const joinMeta = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' · ');

function usePick(projectId: string, kind: string) {
    const attach = useAttachResource(projectId);
    return (id: string) => attach.mutateAsync({ kind, id, attach: true });
}

export function DocumentPicker({ projectId, open, onClose, inProject, currentUserId }: PickerProps & { currentUserId: string | null | undefined }) {
    const { t } = useTranslation();
    const rel = useRelativeTime();
    const elsewhere = useElsewhere(projectId);
    const [search, setSearch] = useState('');
    const mine = useMyDocumentPages(open, useDebounced(search));
    const onPick = usePick(projectId, 'document');
    const items = useMemo<PickerItem[]>(() => (mine.data?.pages.flatMap((p) => p.items) || [])
        .filter(d => !d.userId || !currentUserId || d.userId === currentUserId)
        .map(d => { const { meta, confirm } = elsewhere(d.projectId); return { id: d.id, label: d.name, confirm, meta: joinMeta(docTypeLabel(t, d.docType), rel(d.updatedAt), meta) }; }),
    [mine.data, currentUserId, t, rel, elsewhere]);
    return (
        <ItemPickerDialog
            open={open} onClose={onClose} items={items} alreadyIn={inProject} onPick={onPick}
            move
            title={t('project_frame.move.picker_document', 'Move a document here')}
            description={t('project_frame.move.picker_document_desc', 'Pick from your own documents. It moves into this project, it is not copied: every member can read it and editors can change it.')}
            loading={mine.isPending} error={mine.isError ? t('project_content.documents_picker_error', 'Your documents could not be loaded.') : null}
            onRetry={() => { mine.refetch(); }}
            server={pagedList(mine, setSearch)}
            emptyText={t('project_content.documents_picker_empty', 'You have no documents yet.')}
        />
    );
}

export function NotebookPicker({ projectId, open, onClose, inProject }: PickerProps) {
    const { t } = useTranslation();
    const rel = useRelativeTime();
    const elsewhere = useElsewhere(projectId);
    const [search, setSearch] = useState('');
    const mine = useMyNotebookPages(open, useDebounced(search));
    const onPick = usePick(projectId, 'notebook');
    const items = useMemo<PickerItem[]>(() => (mine.data?.pages.flatMap((p) => p.items) || [])
        .map(n => { const { meta, confirm } = elsewhere(n.projectId); return { id: n.id, label: n.name, confirm, meta: joinMeta(rel(n.lastActivityAt || n.updatedAt), meta) }; }),
    [mine.data, rel, elsewhere]);
    return (
        <ItemPickerDialog
            open={open} onClose={onClose} items={items} alreadyIn={inProject} onPick={onPick}
            move
            title={t('project_frame.move.picker_notebook', 'Move a notebook here')}
            description={t('project_frame.move.picker_notebook_desc', 'Pick from your own notebooks. It moves into this project, it is not copied: members can read it and editors can write in it.')}
            loading={mine.isPending} error={mine.isError ? t('project_content.notebooks_picker_error', 'Your notebooks could not be loaded.') : null}
            onRetry={() => { mine.refetch(); }}
            server={pagedList(mine, setSearch)}
            emptyText={t('project_content.notebooks_picker_empty', 'You have no notebooks yet.')}
        />
    );
}

export function MeetingPicker({ projectId, open, onClose, inProject }: PickerProps) {
    const { t, locale } = useTranslation();
    const elsewhere = useElsewhere(projectId);
    const mine = useMyMeetingsQuery(open);
    const onPick = usePick(projectId, 'meeting');
    const items = useMemo<PickerItem[]>(() => (mine.data || []).map(m => ({
        id: m.id,
        label: m.title || t('project_content.meeting_untitled', 'Untitled meeting'),
        meta: joinMeta(m.createdAt ? new Date(m.createdAt).toLocaleDateString(locale) : '', formatMeetingDuration(m.durationSeconds), elsewhere(m.projectId).meta),
        confirm: elsewhere(m.projectId).confirm,
        // A note in a project is open to the project and to nobody else: one shared another way is not added.
        blocked: m.isPublished || (m.sharedGroups || []).length > 0 || (m.sharedWith || []).length > 0
            ? t('project_content.meeting_already_shared', 'Already shared another way. Make it personal first: a note in a project is open to the whole project, and to nobody else.')
            : undefined,
    })), [mine.data, t, locale, elsewhere]);
    return (
        <ItemPickerDialog
            open={open} onClose={onClose} items={items} alreadyIn={inProject} onPick={onPick}
            move
            title={t('project_frame.move.picker_meeting', 'Move a meeting here')}
            description={t('project_frame.move.picker_meeting_desc', 'Pick from the meetings you recorded. It moves into this project, it is not copied: members can read the notes; only you can change them.')}
            loading={mine.isPending} error={mine.isError ? t('project_content.meetings_picker_error', 'Your meetings could not be loaded.') : null}
            onRetry={() => { mine.refetch(); }}
            emptyText={t('project_content.meetings_picker_empty', 'You have no recorded meetings yet.')}
        />
    );
}

/**
 * Knowledge bases the caller may read, in the project's organisation. The
 * server applies the same two rules; filtering here only spares the user an
 * Add button that is certain to be refused. A project's own files base is
 * left out: it is shown as the project's files.
 */
export function KnowledgeBasePicker({ projectId, open, onClose, inProject, organizationId }: PickerProps & { organizationId: string | null | undefined }) {
    const { t } = useTranslation();
    const readable = useReadableKnowledgeBasesQuery(open);
    const onPick = usePick(projectId, 'knowledge_base');
    const items = useMemo<PickerItem[]>(() => (readable.data || [])
        .filter(kb => kb.source_kind !== 'project_files' && (kb.organization_id || '') === (organizationId || ''))
        .map(kb => ({ id: kb.id, label: kb.name, meta: kb.description || '' })),
    [readable.data, organizationId]);
    return (
        <ItemPickerDialog
            open={open} onClose={onClose} items={items} alreadyIn={inProject} onPick={onPick}
            title={t('project_content.kb_picker_title', 'Link a knowledge base')}
            description={t('project_content.kb_picker_desc', 'Chats in this project will search the knowledge bases you link, for every member.')}
            loading={readable.isPending} error={readable.isError ? t('project_content.kb_picker_error', 'Your knowledge bases could not be loaded.') : null}
            onRetry={() => { readable.refetch(); }}
            emptyText={t('project_content.kb_picker_empty', 'There are no knowledge bases you can link.')}
        />
    );
}
