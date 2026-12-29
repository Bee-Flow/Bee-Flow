// The composer under an open direct chat, with what the next message is about above it: a piece
// of the webpage open beside the chat, or the objects selected in the file beside the chat
// ("Slide 3 · Title", collapsing to "5 items on slides 2–4"), or text selected in a presentation open
// beside the chat (deckSelection.ts). They go with the next message only: sending clears them. "Ask about this" in the file panel, or typing while something is
// selected there, moves the cursor here (sideFileEvents.ts COMPOSER_FOCUS_EVENT).
import { useEffect, useEffectEvent, type RefObject } from 'react';
import InputArea from '../components/chat/InputArea';
import ChatGreeting from '../components/chat/home/ChatGreeting';
import SelectionChips from '../components/chat/SelectionChips';
import { selectionChips } from '../components/chat/sideFile/selectionChips';
import { besideFilePlaceholder } from './sideFileTurn';
import { COMPOSER_FOCUS_EVENT } from '../components/chat/sideFile/sideFileEvents';
import { clearDeckSelection, deckSelectionLabel, useDeckSelection } from '../pages/documents/editor/deckSelection';
import { useTranslation } from '../hooks/useTranslation';
import type { InputAreaProps, ComposerHandle } from '../components/chat/InputArea/index.types';
import type { ChatAttachment } from '../hooks/useChatEngine/historyAttachment';
import type { PreviewSelection } from '../pages/webpages/preview/usePreviewToken';
import type { SideFileState } from './useSideFileState';

interface ConversationComposerProps {
    composerProps: Omit<InputAreaProps, 'onSendMessage'>;
    composerRef: RefObject<ComposerHandle | null>;
    onSend: (text: string, attachments: ChatAttachment[]) => void;
    attachedWebpageSelection: PreviewSelection | null;
    sidePanelWebpageId: string | null;
    clearWebpageSelection: () => void;
    sideFile?: SideFileState | null;
}

export default function ConversationComposer({
    composerProps, composerRef, onSend, attachedWebpageSelection, sidePanelWebpageId, clearWebpageSelection, sideFile = null,
}: ConversationComposerProps) {
    const { t } = useTranslation();
    const fileItems = sideFile?.selection?.items ?? [];
    // A chip stands for one or more refs; a ref may hold spaces (a sheet name, a quote), never a line break.
    const fileChips = selectionChips(fileItems, t).map((chip) => ({
        id: chip.refs.join('\n'), label: chip.label, removeLabel: t('chat_file_viewer.chip_remove', 'Remove {label}', { label: chip.label }),
    }));
    const deck = useDeckSelection();
    const deckLabel = deck ? deckSelectionLabel(deck.selection, t) : '';
    const deckChip = deck ? [{ id: 'deck', label: deckLabel, removeLabel: t('chat_file_viewer.chip_remove', 'Remove {label}', { label: deckLabel }) }] : [];
    const input = composerProps.input;
    const { user, oneSpaceCompact } = composerProps;
    const seed = useEffectEvent((typed: string) => composerRef.current?.seed(`${input ?? ''}${typed}`));
    useEffect(() => {
        const onFocus = (e: CustomEvent<{ typed?: string } | null>) => seed(e?.detail?.typed ?? '');
        window.addEventListener(COMPOSER_FOCUS_EVENT, onFocus as EventListener);
        return () => window.removeEventListener(COMPOSER_FOCUS_EVENT, onFocus as EventListener);
    }, []);
    const webpageChip = attachedWebpageSelection && sidePanelWebpageId ? [{
        id: 'webpage',
        label: `${t('chat.direct_selection_from_page', 'Selection from page')}${attachedWebpageSelection.tagName ? ` · <${attachedWebpageSelection.tagName}>` : ''}`,
        detail: attachedWebpageSelection.text,
        removeLabel: t('webpages.chat.selection_remove', 'Remove selection'),
    }] : [];
    return (
        <>
            <SelectionChips chips={webpageChip} onRemove={clearWebpageSelection} className="mx-4 mb-2" />
            <SelectionChips chips={fileChips} onRemove={(id) => sideFile?.removeRefs(id.split('\n'))} className="mx-4 mb-2" />
            <SelectionChips chips={deckChip} onRemove={() => clearDeckSelection()} className="mx-4 mb-2" />
            <InputArea
                {...composerProps}
                panelGreeting={oneSpaceCompact ? <ChatGreeting compact name={user?.displayName ?? user?.name} /> : null}
                placeholder={besideFilePlaceholder(t, sideFile, fileChips.length > 0 || deckChip.length > 0, composerProps.placeholder)}
                onSendMessage={(text: string, attachments: ChatAttachment[]) => {
                    onSend(text, attachments);
                    // A file shown beside the chat from the composer: from now on its sent copy.
                    sideFile?.sent(attachments.map((a) => a.name));
                    // Single-shot: what was picked goes with this message; the next one starts fresh.
                    if (attachedWebpageSelection) clearWebpageSelection();
                    if (fileItems.length) sideFile?.clearSelection();
                    if (deck) clearDeckSelection();
                }}
            />
        </>
    );
}

/**
 * The chat home's box: the conversation's composer without a webpage beside it, so what is selected in a file not sent
 * yet shows as chips, "Ask about this" puts the cursor here, and sending clears it.
 */
export function HomeComposer({ composerProps, composerRef, onSend, sideFile = null }: Pick<ConversationComposerProps, 'composerProps' | 'composerRef' | 'onSend' | 'sideFile'>) {
    return (
        <ConversationComposer composerProps={{ ...composerProps, shieldApplies: true }} composerRef={composerRef} onSend={onSend}
            attachedWebpageSelection={null} sidePanelWebpageId={null} clearWebpageSelection={() => undefined} sideFile={sideFile} />
    );
}
