/**
 * The composer's sheets: ＋ (context and tools), media, apps, and the pickers
 * the ＋ sheet opens (a document, a meeting, a project) — one open at a time.
 */

import React from 'react';

import type { ComposerExtras } from '@/features/chat/model/composerExtras';
import { panelsFor } from '@/features/chat/model/mediaPanels';
import type { Attachment, ChatContext } from '@/features/chat/model/types';

import { AppsSheet } from './AppsSheet';
import { ContextSheet } from './ContextSheet';
import { DocumentPickerSheet } from './DocumentPickerSheet';
import { MediaSheet } from './MediaSheet';
import { MeetingPickerSheet } from './MeetingPickerSheet';
import { ProjectPickerSheet } from './ProjectPickerSheet';

export type ComposerPanel = 'context' | 'media' | 'apps' | 'documents' | 'meetings' | 'projects' | null;

export interface ComposerPanelsProps {
    open: ComposerPanel;
    onOpen: (panel: ComposerPanel) => void;
    context: ChatContext;
    onChange: (next: ChatContext) => void;
    sources: boolean;
    picker: {
        pickDocument: () => void;
        pickImage: () => void;
        takePhoto: () => void;
        add: (file: Attachment) => void;
    };
    extras: ComposerExtras;
    onVoice?: () => void;
    /** The Image switch and the seeds are the composer's own state: the box and the next send. */
    image: { on: boolean; onChange: (on: boolean) => void };
    onSeed: (seed: string) => void;
}

interface PanelFlags {
    canMedia: boolean;
    canImage: boolean;
    canSeed: boolean;
}

function panelFlags({ mediaGates, incognito, create }: ComposerExtras): PanelFlags {
    return {
        // Images need no sheet (the AI picks their model and shape): the row shows when a tab does.
        canMedia: Boolean(mediaGates && panelsFor(mediaGates).length > 0),
        canImage: Boolean(mediaGates?.image) && !incognito,
        canSeed: Boolean(create) && !incognito,
    };
}

function createRows(flags: PanelFlags, image: ComposerPanelsProps['image'], onSeed: (seed: string) => void) {
    if (!flags.canImage && !flags.canSeed) return undefined;
    return { image: flags.canImage ? image : undefined, onSeed: flags.canSeed ? onSeed : undefined };
}

export function ComposerPanels({ open, onOpen, context, onChange, sources, picker, extras, onVoice, image, onSeed }: ComposerPanelsProps) {
    const { mediaGates, apps, incognito, document, meetings, project } = extras;
    const close = () => onOpen(null);
    const flags = panelFlags(extras);
    return (
        <>
            <ContextSheet
                visible={open === 'context'}
                onClose={close}
                context={context}
                onChange={onChange}
                sources={sources}
                incognito={incognito}
                onDocument={picker.pickDocument}
                onImage={picker.pickImage}
                onCamera={picker.takePhoto}
                addFrom={{
                    onDocuments: document ? () => onOpen('documents') : undefined,
                    onMeetings: meetings ? () => onOpen('meetings') : undefined,
                }}
                create={createRows(flags, image, onSeed)}
                browse={extras.browse}
                project={project ? { selected: project.selected, onPick: () => onOpen('projects'), onStop: () => project.onChange(null) } : undefined}
                tools={{
                    onMedia: flags.canMedia ? () => onOpen('media') : undefined,
                    onApps: apps ? () => onOpen('apps') : undefined,
                    onVoice,
                }}
            />
            {mediaGates && flags.canMedia ? <MediaSheet visible={open === 'media'} onClose={close} gates={mediaGates} /> : null}
            {apps ? <AppsSheet visible={open === 'apps'} onClose={close} /> : null}
            {document ? <DocumentPickerSheet visible={open === 'documents'} onClose={close} onPick={document.onChange} /> : null}
            {meetings ? <MeetingPickerSheet visible={open === 'meetings'} onClose={close} onFile={picker.add} /> : null}
            {project ? <ProjectPickerSheet visible={open === 'projects'} onClose={close} onPick={project.onChange} /> : null}
        </>
    );
}
