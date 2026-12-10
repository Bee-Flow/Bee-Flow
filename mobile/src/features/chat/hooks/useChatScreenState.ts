/**
 * The state a chat screen is built from before it draws anything: the
 * composer's settings, whether the chat is incognito, the document and project
 * it is about, and the conversation itself.
 */

import { useMemo, useState } from 'react';


import { useChatToolExtras, useToolChoices } from './useChatTools';
import { useComposerSettings } from './useComposerSettings';
import { useDirectChat } from './useDirectChat';
import { incognitoTiers } from '../model/incognito';
import type { TierMap } from '../model/tiers';

export interface ChatScreenStateInput {
    id: string | undefined;
    kb?: string;
    draft?: string;
    project?: string;
    memoryOff?: boolean;
    doc?: string;
    docKind?: string;
    incognito?: boolean;
    draftImage?: boolean;
}

export function useChatScreenState(input: ChatScreenStateInput) {
    // The tier dial's brain icon. Per conversation, not persisted: pausing
    // memory is a decision about what you are about to say.
    const [memoryEnabled, setMemoryEnabled] = useState(!input.memoryOff);
    const composer = useComposerSettings(input.kb);
    // Incognito is decided before the first message and cannot change after it:
    // a conversation that has started is either stored or it is not.
    const [incognito, setIncognito] = useState(input.incognito ?? false);
    const choices = useToolChoices({ doc: input.doc, docKind: input.docKind });
    const chat = useDirectChat({
        id: input.id,
        draft: input.draft,
        settings: composer.settings,
        memoryEnabled: memoryEnabled && !incognito,
        project: input.project,
        projectChoice: choices.projectChoice === undefined ? undefined : (choices.projectChoice?.id ?? null),
        document: choices.document,
        draftImage: input.draftImage,
        incognito,
    });
    const tools = useChatToolExtras({ choices, ownProjectId: chat.projectId, incognito });
    const memory = useMemo(() => ({ enabled: memoryEnabled, onToggle: () => setMemoryEnabled((v) => !v) }), [memoryEnabled]);
    // Incognito offers no tier that runs something stored (Investigate).
    const tiers: TierMap = useMemo(() => (incognito ? incognitoTiers(composer.tiers) : composer.tiers), [incognito, composer.tiers]);
    return { composer, incognito, setIncognito, memory: incognito ? undefined : memory, tiers, chat, tools };
}
