// "Edit" in Documents opens a chat with the file beside it. Closing that file, while nobody said anything in the chat,
// goes back to where the person came from (Documents), not to an empty new chat. Once they speak, or leave for
// another address, the chat is theirs and closing the panel only closes the panel.
import { navigate } from '@/router/history';

interface Return { to: string; chatPath: string }

let waiting: Return | null = null;

const here = (): string => window.location.pathname + window.location.search + window.location.hash;

/** Call before the chat opens: the page the person is on is what a Close goes back to. `chatPath`: the chat's address. */
export function rememberDocumentsReturn(chatPath: string): void {
    waiting = { to: here(), chatPath };
}

/** The panel hands its file over to another page (Studio, a project): that is not a Close, nothing to go back to. */
export function forgetDocumentsReturn(): void {
    waiting = null;
}

/**
 * The panel was closed: when the chat made for it is still on screen and nothing was said in it, go back to the page
 * Edit was started from. True when it went back.
 */
export function leaveToDocuments(messages: readonly unknown[]): boolean {
    const back = waiting;
    if (!back) return false;
    if (window.location.pathname !== back.chatPath) { waiting = null; return false; }
    if (messages.some((m) => (m as { role?: unknown } | null)?.role === 'user')) { waiting = null; return false; }
    waiting = null;
    navigate(back.to);
    return true;
}
