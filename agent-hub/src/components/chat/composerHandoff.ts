// Files handed to the composer of a new regular chat from another page ("Ask Bee" on a filled-in template): kept
// here until the composer of the new chat takes them, then attached as if the person had picked them, so they are
// uploaded with the first message and stay files of that conversation (office_edit works on them).
import { useEffect, useEffectEvent } from 'react';
import { openNewDirectChat } from '@/AgentHub/hubUrl';

interface Handoff { files: File[]; text: string }

let pending: Handoff | null = null;
// The handoff asks for Image to be on in that new chat only (a picture opened for editing); the stored switch stays as it is.
let imageWanted = false;
const HANDOFF_EVENT = 'beeflow:composer-handoff';

/**
 * Open a new regular chat with these files in its composer (and, optionally, a first line typed). `image`: the chat
 * starts with the Image switch on, for that chat alone.
 */
export function askBeeWithFiles(files: File[], text = '', options: { image?: boolean } = {}): void {
    pending = { files, text };
    imageWanted = !!options.image;
    openNewDirectChat();
    window.dispatchEvent(new Event(HANDOFF_EVENT));
}

/**
 * Open a new regular chat with this text typed in its composer, NOT sent: the person reads it, changes it and
 * presses Enter themselves (a scenario's "Try it" in the Learning Center).
 */
export function openChatWithPrompt(prompt: string): void {
    askBeeWithFiles([], prompt);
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

/** Whether the handoff asked for Image on in its chat, taken once. */
export function takeImageWanted(): boolean {
    const wanted = imageWanted;
    imageWanted = false;
    return wanted;
}

/** The chat takes the handoff's wish for Image on, on mount and whenever more arrives; `turnOn` is for this chat only. */
export function useImageWanted(turnOn: () => void): void {
    const claim = useEffectEvent(() => { if (takeImageWanted()) turnOn(); });
    useEffect(() => {
        claim();
        window.addEventListener(HANDOFF_EVENT, claim);
        return () => window.removeEventListener(HANDOFF_EVENT, claim);
    }, []);
}
