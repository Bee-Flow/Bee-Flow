/**
 * What the fill-in form reads and does besides typing: the document itself
 * (read again when the host counts a new revision), the project's people by
 * name, asking a colleague, notes, the preview, and "Let Bee fill in from a
 * source" with what it proposed until the person confirms or skips it.
 */

import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { describeError } from '@/core/api/errors';
import { listTranscriptions } from '@/features/recording';
import { useToast } from '@/shared/ui';

import { listStudioDocuments } from '../api/endpoints';
import type { FillProposal, FillProposals, FillSourceKind, FillTeam } from '../api/fillReaders';
import { studioDocumentKeys } from '../api/keys';
import { addFieldNote, askColleagues, closeValueRequest, fillPreview, loadFillDocument, loadProjectPeople, proposeFromSource, removeFieldNote } from '../api/templateFill';

const fillKey = (id: string) => [...studioDocumentKeys.all, 'fill', id] as const;

/** The form's document; a new `revision` (a new tool result in a live turn) reads it again. */
export function useFillDocument(id: string, revision = 0) {
    return useQuery({
        queryKey: [...fillKey(id), revision],
        queryFn: ({ signal }) => loadFillDocument(id, signal),
        placeholderData: (previous) => previous,
        staleTime: 5_000,
    });
}

export function useProjectPeople(projectId: string | null) {
    return useQuery({
        queryKey: ['projects', 'members', projectId ?? ''],
        queryFn: ({ signal }) => loadProjectPeople(projectId ?? '', signal),
        enabled: !!projectId,
        staleTime: 60_000,
    });
}

export function useFillPreview(id: string, enabled: boolean) {
    return useQuery({ queryKey: [...fillKey(id), 'preview'], queryFn: ({ signal }) => fillPreview(id, signal), enabled, staleTime: 0, gcTime: 0 });
}

/** Asking colleagues, closing a request, and notes: each answer is the team's part as it is now. */
export function useTeamActs(id: string, setTeam: (team: FillTeam) => void) {
    const { toast } = useToast();
    const run = useMutation({
        mutationFn: (act: () => Promise<FillTeam>) => act(),
        onSuccess: setTeam,
        onError: (error) => toast(describeError(error).message, 'error'),
    });
    const go = (act: () => Promise<FillTeam>) => run.mutateAsync(act).then(() => true, () => false);
    return {
        busy: run.isPending,
        ask: (fields: string[], assigneeIds: string[], message?: string) => go(() => askColleagues(id, fields, assigneeIds, message)),
        closeRequest: (requestId: string) => go(() => closeValueRequest(id, requestId)),
        addNote: (key: string, text: string) => go(() => addFieldNote(id, key, text)),
        removeNote: (noteId: string) => go(() => removeFieldNote(id, noteId)),
    };
}

export interface SourceItem {
    id: string;
    name: string;
}

/** What Bee may read: the person's meetings that are done, or their other documents (not a spreadsheet or a file). */
export function useSourceItems(kind: FillSourceKind, enabled: boolean, documentId: string) {
    return useQuery({
        queryKey: [...fillKey(documentId), 'sources', kind],
        enabled,
        staleTime: 30_000,
        queryFn: async ({ signal }): Promise<SourceItem[]> => {
            if (kind === 'meeting') {
                const notes = await listTranscriptions(signal, 50);
                return notes.filter((m) => m.status !== 'processing').map((m) => ({ id: m.id, name: m.title }));
            }
            const rows = await listStudioDocuments({ kind: 'document', family: null, place: 'all', query: '' }, 0, signal);
            return rows.filter((d) => d.id !== documentId && d.docType !== 'spreadsheet' && d.docType !== 'file').map((d) => ({ id: d.id, name: d.name }));
        },
    });
}

/** What Bee proposed from a source and the person has not confirmed or skipped yet. */
export function useSourceProposals(documentId: string) {
    const [result, setResult] = useState<FillProposals | null>(null);
    const read = useMutation({
        mutationFn: (source: { kind: FillSourceKind; id: string }) => proposeFromSource(documentId, source),
        onSuccess: setResult,
    });
    const open: FillProposal[] = result?.proposals ?? [];
    return {
        result,
        open,
        read,
        valueOf: (key: string) => open.find((p) => p.key === key),
        drop: (key: string) => setResult((r) => (r ? { ...r, proposals: r.proposals.filter((p) => p.key !== key) } : r)),
        clear: () => setResult(null),
    };
}

export type SourceProposals = ReturnType<typeof useSourceProposals>;
