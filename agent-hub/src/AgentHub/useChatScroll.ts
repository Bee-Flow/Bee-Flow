import { useCallback, useEffect, useRef, useState } from 'react';
import followToBottom from './followToBottom';
import createStickToLatest from './stickToLatest';

/**
 * Scroll behaviour of the message list: follow the latest content while the
 * reader is at the bottom (stickToLatest.ts), jump down right after they send
 * (`shouldForceScrollRef`), and open a loaded conversation at its latest
 * message (`openAtLatest`).
 */
export default function useChatScroll(messages: { isStreaming?: boolean }[]) {
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const messagesContainerRef = useRef<HTMLDivElement>(null);
    const shouldForceScrollRef = useRef(false);
    const [stick] = useState(createStickToLatest);
    // Bumped right before a loaded conversation's messages are set, in the
    // same batch: the effect below then opens it at its latest message
    // (BFSF-453). State rather than a flag on shouldForceScrollRef: its
    // effect runs on the commit that renders those messages, and the
    // effect's cleanup ends the follow when the next conversation opens.
    const [openAtLatestTick, setOpenAtLatestTick] = useState(0);
    const openAtLatest = useCallback(() => setOpenAtLatestTick(n => n + 1), []);

    // Every messages change: bind to the list element on screen now (the
    // direct and agent chats render their own), then follow or force.
    // Growth between these commits is caught by the follower's observers.
    useEffect(() => {
        stick.bind(messagesContainerRef.current);
        if (shouldForceScrollRef.current) {
            shouldForceScrollRef.current = false;
            stick.forceStick();
            return;
        }
        stick.follow();
    }, [messages, stick]);

    useEffect(() => () => stick.detach(), [stick]);

    // A conversation that was just loaded or restored opens at its latest
    // message, and stays there while images and code blocks finish laying
    // out, until the reader scrolls up (BFSF-453). The cleanup stops the
    // follow when the next conversation opens or the hub unmounts.
    useEffect(() => {
        if (openAtLatestTick === 0) return undefined;
        const container = messagesContainerRef.current;
        return container ? followToBottom(container) : undefined;
    }, [openAtLatestTick]);

    return { messagesEndRef, messagesContainerRef, shouldForceScrollRef, openAtLatest };
}
