/**
 * What the ＋ sheet adds to a chat beyond files: the document Bee reads
 * (`sidePanelDocument`), the project it draws on, the notes of a meeting, the
 * Create rows and Browse websites. The choices are state of the screen (a
 * turn carries them); the extras are what the composer is told it may offer.
 * Used by the home composer and by the chat screen alike.
 */

import { useCallback, useMemo, useState } from 'react';

import { useProjects } from '@/features/projects';
import { useStudioDocument } from '@/features/studioDocuments';

import { useBrowseGate } from './useComposerStatus';
import type { ChatProject, ComposerExtras } from '../model/composerExtras';
import { docKindOf } from '../model/documentPick';
import type { SidePanelDocument } from '../model/types';

/** The two choices of a chat: the document, and a project picked or switched off (undefined: the chat's own). */
export function useToolChoices(initial: { doc?: string; docKind?: string }) {
    const [document, setDocument] = useState<SidePanelDocument | null>(() =>
        initial.doc ? { id: initial.doc, kind: docKindOf(initial.docKind) } : null,
    );
    const [projectChoice, setProjectChoice] = useState<ChatProject | null | undefined>(undefined);
    return { document, setDocument, projectChoice, setProjectChoice };
}

export interface ChatToolsInput {
    choices: ReturnType<typeof useToolChoices>;
    /** The project the chat already belongs to: a saved chat's, or the one a new chat started in. */
    ownProjectId: string | null;
    incognito: boolean;
}

export function useChatToolExtras({ choices, ownProjectId, incognito }: ChatToolsInput): Pick<ComposerExtras, 'document' | 'meetings' | 'create' | 'browse' | 'project' | 'incognito'> {
    const { document, setDocument, projectChoice, setProjectChoice } = choices;
    const browse = useBrowseGate();
    const projects = useProjects();
    // A document handed over by id alone is named from the library.
    const unnamed = document && !document.name && document.kind !== 'notebook' ? document.id : '';
    const fetched = useStudioDocument(unnamed);
    const name = document?.name ?? fetched.data?.name;

    const effectiveProjectId = projectChoice === undefined ? ownProjectId : (projectChoice?.id ?? null);
    const projectName = projects.data?.find((p) => p.id === effectiveProjectId)?.name;
    const choiceName = projectChoice?.name;
    const selectedProject = useMemo<ChatProject | null>(
        () => (effectiveProjectId ? { id: effectiveProjectId, name: choiceName ?? projectName ?? '' } : null),
        [effectiveProjectId, choiceName, projectName],
    );

    const onDocument = useCallback((next: SidePanelDocument | null) => setDocument(next), [setDocument]);
    const onProject = useCallback((next: ChatProject | null) => setProjectChoice(next), [setProjectChoice]);

    return useMemo(
        () =>
            incognito
                ? { incognito: true as const, browse }
                : {
                      document: { selected: document ? { ...document, name } : null, onChange: onDocument },
                      meetings: true,
                      create: true,
                      browse,
                      project: { selected: selectedProject, onChange: onProject },
                  },
        [incognito, browse, document, name, onDocument, onProject, selectedProject],
    );
}
