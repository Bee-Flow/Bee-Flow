/**
 * What the Cowork pages keep in this tab, so that a reload or a visit to another page throws nothing away: the sentence
 * that is not done yet (typed, being read, or waiting for its readback) and the assignment whose set-up the home
 * follows. Per account, and gone with the tab or at sign-out. Without storage (a private window) nothing is kept and nothing breaks.
 */
import { getCurrentUser, scopedKey } from '@/utils/scopedStorage';

/** The assignment the home follows while its steps are made. */
export interface FollowedTask {
    id: string;
    title: string;
    /** What was asked, in the member's own words. */
    sentence: string;
}

// The account's own prefix: signing out sweeps it (scopedStorage.clearUser).
const keyOf = (what: string): string => scopedKey(getCurrentUser() ?? '', `cowork.${what}`);

function read(what: string): string {
    try {
        return window.sessionStorage.getItem(keyOf(what)) ?? '';
    } catch {
        return '';
    }
}

/** Whether it could be kept: without storage the page works the same, only a reload starts empty. */
function write(what: string, value: string): boolean {
    try {
        if (value) window.sessionStorage.setItem(keyOf(what), value);
        else window.sessionStorage.removeItem(keyOf(what));
        return true;
    } catch {
        return false;
    }
}

export type KeptSentence = 'home' | 'new';

/** The sentence kept for Bee's input on the home, or for "Set it up yourself". */
export const keptSentence = (where: KeptSentence): string => read(`sentence.${where}`);
export const keepSentence = (where: KeptSentence, text: string): boolean => write(`sentence.${where}`, text.slice(0, 4000).trim());

export function followedTask(): FollowedTask | null {
    try {
        const task = JSON.parse(read('setup') || 'null') as Partial<FollowedTask> | null;
        return task && typeof task.id === 'string' ? { id: task.id, title: String(task.title ?? ''), sentence: String(task.sentence ?? '') } : null;
    } catch {
        return null;
    }
}

export const keepFollowed = (task: FollowedTask | null): boolean => write('setup', task ? JSON.stringify(task) : '');
