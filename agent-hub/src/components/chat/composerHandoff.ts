// Files handed to the composer of a new regular chat from another page ("Ask Bee" on a filled-in template): kept
// here until the composer of the new chat takes them, then attached as if the person had picked them, so they are
// uploaded with the first message and stay files of that conversation (office_edit works on them).
import { useEffect, useEffectEvent } from 'react';
import { openNewDirectChat } from '@/AgentHub/hubUrl';

interface Handoff { files: File[]; text: string }

let pending: Handoff | null = null;
const HANDOFF_EVENT = 'beeflow:composer-handoff';

/** Open a new regular chat with these files in its composer (and, optionally, a first line typed). */
export function askBeeWithFiles(files: File[], text = ''): void {
    pending = { files, text };
    openNewDirectChat();
    window.dispatchEvent(new Event(HANDOFF_EVENT));
}

/** Attach these files to the chat's own composer, as if the person had picked them there. */
export function handFilesToComposer(files: File[]): void {
    pending = { files, text: '' };
    window.dispatchEvent(new Event(HANDOFF_EVENT));
}

/** What is waiting for the composer, taken once. */
export function takeComposerHandoff(): Handoff | null {
    const taken = pending;
    pending = null;
    return taken;
}

/** The composer takes what was handed to it, on mount and whenever more arrives, while `enabled`. */
export function useComposerHandoff(enabled: boolean, accept: (files: File[], text: string) => void): void {
    const claim = useEffectEvent(() => {
        const handed = enabled ? takeComposerHandoff() : null;
        if (handed) accept(handed.files, handed.text);
    });
    useEffect(() => {
        claim();
        const onHandoff = () => claim();
        window.addEventListener(HANDOFF_EVENT, onHandoff);
        return () => window.removeEventListener(HANDOFF_EVENT, onHandoff);
    }, [enabled]);
}
