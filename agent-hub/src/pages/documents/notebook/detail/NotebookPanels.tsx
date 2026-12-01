/**
 * The open notebook's side panels, as the view hands them to the workspace
 * shell: the sources rail, the private AI chat, and the overlays (a citation,
 * the signing dialog, the version history drawer).
 */
import React, { useState } from 'react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import NotebookSources from '../NotebookSources';
import NotebookChat from '../NotebookChat';
import CitationOverlay from '../CitationOverlay';
import SendForSigningModal from '../SendForSigningModal';
import type useSourcesPolling from '../hooks/useSourcesPolling';
import type useNotebookChat from './useNotebookChat';
import type useNotebookExports from './useNotebookExports';


export function NotebookSourcesPanel({ sources, readOnly, showMeetingNotes }: {
    sources: ReturnType<typeof useSourcesPolling>;
    readOnly: boolean;
    showMeetingNotes: boolean;
}) {
    const [dragOver, setDragOver] = useState(false);
    const Sources = NotebookSources;
    return (
        <Sources
            sources={sources.sources}
            readOnly={readOnly}
            onFileUpload={sources.handleFileUpload}
            onAddUrl={sources.handleAddUrl}
            onAddText={sources.handleAddText}
            onAddMeeting={sources.handleAddMeeting}
            onDeleteSource={sources.handleDeleteSource}
            onRetrySource={sources.handleRetrySource}
            onCancelSource={sources.handleCancelSource}
            onRenameSource={sources.handleRenameSource}
            onReorderSources={sources.handleReorderSources}
            onBulkDelete={sources.handleBulkDelete}
            onPreviewSource={sources.fetchSourceContent}
            dragOver={dragOver}
            setDragOver={setDragOver}
            totalWords={sources.totalWords}
            readyCount={sources.readySources.length}
            showMeetingNotes={showMeetingNotes}
            uploads={sources.uploads}
            pendingDelete={sources.pendingDelete}
            onUndoDelete={sources.undoDelete}
            onRetryUpload={sources.retryUpload}
            onDismissUpload={sources.dismissUpload}
        />
    );
}

/** What the empty chat says and offers: to a reader (or in the archive) only answers, and nothing to ask about before the first source is there. */
function startOf(t: TranslateFn, readOnly: boolean, noSources: boolean) {
    if (noSources) {
        return {
            intro: readOnly
                ? t('documents_editor.bee.notebook_intro_reader_empty', 'This notebook has no sources yet for Bee to answer from.')
                : t('documents_editor.bee.notebook_intro_empty', 'Add a source on the left, and Bee answers from it. Bee can also write in this notebook.'),
            prompts: [],
        };
    }
    return {
        intro: readOnly
            ? t('documents_editor.bee.notebook_intro_reader', 'Bee answers from the sources of this notebook. Ask anything, or start with:')
            : t('documents_editor.bee.notebook_intro', 'Bee answers from your sources and can write in this notebook. Ask anything, or start with:'),
        prompts: [
            t('documents_editor.bee.notebook_summary', 'Summarise my sources'),
            t('documents_editor.bee.notebook_points', 'List the most important points'),
            ...(readOnly ? [] : [t('documents_editor.bee.notebook_draft', 'Write a first draft from my sources')]),
        ],
    };
}

export function NotebookChatPanel({ chat, modelTiers, selectedTier, onTierChange, readOnly, privateHint, sourceCount, onCitationClick, onClose }: {
    chat: ReturnType<typeof useNotebookChat>;
    modelTiers: unknown;
    selectedTier: string;
    onTierChange: (tier: string) => void;
    readOnly: boolean;
    privateHint: boolean;
    sourceCount: number | null;
    onCitationClick: (source: unknown) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const Chat = NotebookChat as unknown as React.ComponentType<any>;
    return (
        <Chat
            messages={chat.messages}
            isLoading={chat.isLoading}
            locked={chat.locked}
            unsent={chat.unsent}
            onUnsentShown={chat.onUnsentShown}
            onSend={chat.send}
            onStop={chat.stop}
            onRetry={chat.retry}
            onEdit={chat.edit}
            modelTiers={modelTiers}
            selectedTier={selectedTier}
            onTierChange={onTierChange}
            // A viewer's chat can quote the notebook but not write into it.
            onInsertToDocument={readOnly ? null : chat.insertIntoDocument}
            onCitationClick={onCitationClick}
            onClose={onClose}
            start={startOf(t, readOnly, sourceCount === 0)}
            placeholder={t('documents_editor.bee.notebook_placeholder', 'Ask about your sources')}
            newChatHint={t('notebooks.new_chat_hint', 'Start a new chat (this history is deleted)')}
            // null until the sources are known: "0 sources" only when it IS none.
            sourceCount={sourceCount}
            privateHint={privateHint}
            onNewChat={() => { void chat.newChat(); }}
            clearingChat={chat.clearingChat}
        />
    );
}

export function NotebookOverlays({ citationSource, onCloseCitation, signOpen, onCloseSign, exportsApi, title, versions }: {
    citationSource: unknown;
    onCloseCitation: () => void;
    signOpen: boolean;
    onCloseSign: () => void;
    exportsApi: ReturnType<typeof useNotebookExports>;
    title: string;
    versions: React.ReactNode;
}) {
    const Citation = CitationOverlay;
    const Sign = SendForSigningModal;
    return (
        <>
            <Citation source={citationSource} onClose={onCloseCitation} />
            <Sign
                open={signOpen}
                onClose={onCloseSign}
                onSend={exportsApi.handleSendForSigning}
                sending={exportsApi.signSending}
                error={exportsApi.signError}
                onClearError={exportsApi.clearSignError}
                notebookTitle={title}
            />
            {versions}
        </>
    );
}
