// How the chat's cards and chips reach the file panel beside the chat, and how the panel reaches the
// composer, without props through every layer in between:
//
//   beeflow:open-file-side  { name, version?, local? }  a card's or an attachment chip's Open (a file still in
//                                                the composer brings its own bytes, `local`); the chat shell
//                                                claims it (preventDefault) and opens the panel
//                                                `webSources`: the web sources of an answer instead of a file
//                                                `research`: an Investigate run's activity instead of a file
//   the side panel's host                        whether a chat on screen has a place beside it to open things in
//   beeflow:composer-focus  { typed }            "Ask about this", or typing while something is
//                                                selected: the composer takes the cursor (and the key)
//   the shown file                               which file the panel shows, so its card in the chat
//                                                can shrink to "Open on the right"
import { useSyncExternalStore } from 'react';
import { OPEN_FILE_SIDE_EVENT } from '@/hooks/useChatEngine/sse/showFile';
import type { WebSearchCard } from '../webResults/webResultsModel';

export { OPEN_FILE_SIDE_EVENT };
export const COMPOSER_FOCUS_EVENT = 'beeflow:composer-focus';

/**
 * The web sources of an answer, shown beside the chat in place of a file. The panel follows the answer in the chat
 * that holds these searches (`key`, webResultsModel.ts searchesKey); `searches` and `answer` are what it shows until
 * it finds that answer. `title` is the panel's heading, in the reader's language.
 */
export interface WebSourcesTarget { key: string; title: string; searches: WebSearchCard[]; answer: string }

/** An Investigate run's activity, shown beside the chat in place of a file: the panel follows the message of `runId`. */
export interface ResearchTarget { runId: string; title: string }

export interface OpenFileDetail {
    name: string;
    /** A version to show; absent: the latest, and follow new ones. */
    version?: number | null;
    /** The panel opens by itself because this version just arrived in the chat (its changes are outlined). */
    arrived?: number;
    /** A file still in the composer, not sent yet: its own bytes, shown until the sent copy is there. */
    local?: Blob;
    /** Opened for the person without a click of theirs (the AI's show_file): the focus stays where it is. */
    quiet?: boolean;
    /** A new, empty file ("New" → Word in Documents): the composer asks what it should become. */
    fresh?: { documentId: string };
    /** A picture of the chat: where it is read from; the panel shows it fitted, with zoom. */
    picture?: string;
    /** The web sources of an answer. With `picture`: a photo opened from them, with the way back to them. */
    webSources?: WebSourcesTarget;
    /** The activity of an Investigate run (research/ResearchActivityPanel). */
    research?: ResearchTarget;
}

let panelHosts = 0;

/** A chat with a place beside it is on screen (ChatSidePanels) until the returned function runs. */
export function hostSidePanel(): () => void {
    panelHosts += 1;
    return () => { panelHosts -= 1; };
}

/** Whether what is opened beside the chat will be shown there (not in an incognito chat or an embedded one). */
export const sidePanelHosted = (): boolean => panelHosts > 0;

/** Ask the chat shell to show a file beside the chat. True when something took it. */
export function openFileBeside(detail: OpenFileDetail): boolean {
    if (typeof window === 'undefined') return false;
    const event = new CustomEvent<OpenFileDetail>(OPEN_FILE_SIDE_EVENT, { detail, cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
}

/** Move the cursor to the composer, with what was typed in the panel, if anything. */
export function focusComposer(typed = ''): void {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent<{ typed: string }>(COMPOSER_FOCUS_EVENT, { detail: { typed } }));
}

const PANEL = '[data-testid="side-file-panel"]';
const CHAT_BOX = '[data-testid="chat-input-form"] textarea';
/**
 * Frames the chat's box is looked after while a chat that just opened draws and settles (about a second and a half): a
 * part of the page that is hidden for a moment (a panel still loading) drops the focus, and it comes back.
 */
const BOX_FRAMES = 90;

/** The focus went nowhere: the page itself, or an element that is gone. */
const focusLost = (active: Element | null): boolean => !active || active === document.body || !active.isConnected;

/** Nobody holds the focus, or the file panel does. */
const focusFree = (): boolean => {
    const active = document.activeElement;
    return focusLost(active) || !!active?.closest(PANEL);
};

/** The chat's box that is on screen and ready (the first one when the page cannot say what is drawn). */
function readyBox(): HTMLTextAreaElement | null {
    const boxes = [...document.querySelectorAll<HTMLTextAreaElement>(CHAT_BOX)].filter((b) => !b.disabled);
    return boxes.find((b) => b.getClientRects().length > 0) ?? boxes[0] ?? null;
}

/**
 * The cursor into the chat's message box: the composer takes it itself; a box that is not there yet (a chat that just
 * opened) or not ready (still disabled) is waited for, and while the chat settles a focus that drops to nowhere goes
 * back into the box. Somebody who moved the focus elsewhere keeps it.
 */
export function focusChatBox(frames = BOX_FRAMES): void {
    if (typeof window === 'undefined') return;
    focusComposer();
    let held = false;
    const attempt = (left: number) => requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active instanceof HTMLTextAreaElement && active.matches(CHAT_BOX)) held = true;
        else if (held ? !focusLost(active) : !focusFree()) return;
        else readyBox()?.focus();
        if (left > 1) attempt(left - 1);
    });
    attempt(frames);
}

/** The file the panel shows, and its version on screen (null: not known yet). */
export interface ShownFile { name: string; version: number | null }

let shownFile: ShownFile | null = null;
const listeners = new Set<() => void>();

/** The panel says which file it shows, at which version (null when closed). */
export function setShownFile(next: ShownFile | null): void {
    if (shownFile === next || (shownFile && next && shownFile.name === next.name && shownFile.version === next.version)) return;
    shownFile = next;
    for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => { listeners.delete(l); };
};

/** The file the panel shows, or null. */
export function useShownFile(): ShownFile | null {
    return useSyncExternalStore(subscribe, () => shownFile, () => null);
}

/** Whether the panel shows this card's file at this card's version (a card or a panel without a version: by name). */
export function isShownCard(shown: ShownFile | null, name: string | null | undefined, version: number | null): boolean {
    if (!shown || !name || shown.name.toLowerCase() !== name.toLowerCase()) return false;
    return version === null || shown.version === null || shown.version === version;
}
