/**
 * The conversation screen. `id` is a conversation id or the literal `new`;
 * `kb` seeds a knowledge base, `project` files a new chat in a project and
 * `draft` is sent once on mount, `memory=off` starts it with memory saving
 * paused. `doc` (with `docKind`: notebook, page or deck) opens the chat about
 * one Documents page, `incognito=1` starts an incognito chat and `image=1`
 * makes the draft ask for an image (see features/chat/screens/ChatScreen.tsx).
 */

import { useLocalSearchParams } from 'expo-router';
import React from 'react';

import { ChatScreen } from '@/features/chat';

export default function ChatRoute() {
    const { id, kb, draft, project, memory, doc, docKind, incognito, image } = useLocalSearchParams<{
        id: string;
        kb?: string;
        draft?: string;
        project?: string;
        memory?: string;
        doc?: string;
        docKind?: string;
        incognito?: string;
        image?: string;
    }>();
    return (
        <ChatScreen
            id={id}
            kb={kb}
            draft={draft}
            project={project}
            memoryOff={memory === 'off'}
            doc={doc}
            docKind={docKind}
            incognito={incognito === '1'}
            draftImage={image === '1'}
        />
    );
}
