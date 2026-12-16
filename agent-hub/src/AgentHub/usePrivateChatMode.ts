import { useState } from 'react';
import { ncDraftSurface } from '@/utils/ncDraft';
import { incognitoModelTiers } from '@/components/chat/incognito/incognitoChat';
import { openNewDirectChat } from './hubUrl';
import type { DirectChatViewProps } from './DirectChatView';

type PrivateChat = Pick<DirectChatViewProps,
    'modelTiers' | 'incognito' | 'user' | 'sidePanelDocumentId' | 'sidePanelWebpageId'
    | 'currentDirectConversation' | 'currentDirectConversationRow' | 'sideFile' | 'activeProject'>;

function officePanel({ user, sideFile, activeProject, sidePanelDocumentId, currentDirectConversation, currentDirectConversationRow }: PrivateChat) {
    if (user?.oneSpaceDocument !== true || !sideFile || activeProject || sidePanelDocumentId || currentDirectConversationRow?.project_id) return null;
    const isPrivate = [currentDirectConversation, currentDirectConversationRow].every(row => !row?.shared_scope || row.shared_scope === 'private');
    return isPrivate ? { ...sideFile, newChat: openNewDirectChat } : null;
}

/** Connect a verified host only to a compatible private chat. */
export function usePrivateChatMode(props: PrivateChat) {
    const { modelTiers, incognito, user, sidePanelDocumentId, sidePanelWebpageId, currentDirectConversation } = props;
    // A saved chat can still be empty if its first answer failed.
    const openChatId = incognito ? null : currentDirectConversation?.id || null;
    // The host frame lasts for the whole visit, including the first send.
    const [oneSpaceCompact] = useState(() => {
        const surface = ncDraftSurface();
        return surface?.kind === 'onespace' && surface.compact === true;
    });
    // A document-only chat, like incognito, does not support Swarm.
    const [officeMode, setOfficeMode] = useState(false);
    const tiers = (incognito || officeMode ? incognitoModelTiers(modelTiers) : modelTiers) as PrivateChat['modelTiers'];
    const oneSpace = {
        oneSpaceCompact: oneSpaceCompact && !sidePanelDocumentId,
        oneSpacePageVersion: !sidePanelWebpageId && currentDirectConversation?.shared_scope !== 'project'
            ? user?.oneSpacePageVersion : undefined,
        oneSpaceScreenOnly: user?.oneSpaceScreenOnly === true,
        onOfficeMode: setOfficeMode,
        oneSpaceFlow: user?.oneSpaceFlow === true,
        oneSpaceFiles: officePanel(props),
    };
    return { tiers, officeMode, openChatId, oneSpaceCompact, oneSpace };
}
