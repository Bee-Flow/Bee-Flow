/** What only some chat surfaces offer in the composer. */

import type { MediaKind } from './mediaCatalog';
import type { ShieldWords } from './shieldLine';
import type { SidePanelDocument } from './types';

/** A project a private chat draws on. */
export interface ChatProject {
    id: string;
    name: string;
}

/** Memoise it where it is built: a new object re-renders the composer. */
export interface ComposerExtras {
    /** The Privacy Shield's claim beside send. */
    shield?: ShieldWords | null;
    /** Which media generators this person may use; any true adds "Create media". */
    mediaGates?: Readonly<Record<MediaKind, boolean>>;
    /** Offer the apps this chat may reach. */
    apps?: boolean;
    /** Offer dictation beside send. */
    dictation?: boolean;
    /** This send goes into a thread. */
    thread?: { title: string | null; onExit: () => void } | null;
    /** A sentence about the context that did not work out (a knowledge base that could not be saved). */
    notice?: string | null;
    /** An incognito chat: nothing is stored, so no files go along. */
    incognito?: boolean;
    /** "From Documents": the page or deck Bee reads for this chat, and the way to change it. */
    document?: { selected: (SidePanelDocument & { name?: string }) | null; onChange: (next: SidePanelDocument | null) => void };
    /** "From Meetings": add the notes of a meeting as a file. */
    meetings?: boolean;
    /** "Create": a document, a spreadsheet or a presentation starts as a request in the box. */
    create?: boolean;
    /** "Browse websites" beside web search, where a browser is set up and the organisation allows it. */
    browse?: boolean;
    /** "Use a project": the project this private chat draws on. */
    project?: { selected: ChatProject | null; onChange: (next: ChatProject | null) => void };
}
