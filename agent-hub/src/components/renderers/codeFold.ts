/**
 * How a code block in a chat answer is folded, decided from its text alone.
 *
 * The web and the phone share this rule (the phone runs a generated copy, see
 * scripts/shared-mirror.manifest.json), so a block folds at the same length on
 * both. It is a line count, never a measured height: a measurement only exists
 * after the block has painted at full height, so a block decided that way
 * paints tall and then snaps shut.
 *
 *   growing         short enough to show whole (or a fold would hide too little)
 *   streaming-tail  long and still being written: a fixed window that follows
 *                   the newest line, so the page does not grow with the code
 *   folded          long and complete: the first lines, and "Show all N lines"
 *   expanded        the reader asked for all of it; that choice always wins
 */

/** A block longer than this many lines can fold. */
export const FOLD_AT_LINES = 25;
/** How many lines a folded block shows on the web. */
export const VISIBLE_LINES = 20;
/** A fold must hide at least this many lines, or it is not worth a button. */
export const MIN_HIDDEN = 6;

export type CodeFoldState = 'growing' | 'streaming-tail' | 'folded' | 'expanded';

export interface CodeFoldInput {
    /** Lines in the block as it is now. */
    lines: number;
    /** The answer around the block is still streaming. */
    live: boolean;
    /** The reader chose to see the whole block. */
    userExpanded: boolean;
    /** How many lines the folded window shows (the phone shows fewer). */
    visibleLines?: number;
}

/** Whether a block of this length gets a fold at all. */
export function isFoldable(lines: number, visibleLines: number = VISIBLE_LINES): boolean {
    return lines > FOLD_AT_LINES && lines - visibleLines >= MIN_HIDDEN;
}

export function codeFold({ lines, live, userExpanded, visibleLines = VISIBLE_LINES }: CodeFoldInput): CodeFoldState {
    if (!isFoldable(lines, visibleLines)) return 'growing';
    if (userExpanded) return 'expanded';
    return live ? 'streaming-tail' : 'folded';
}

/** The number of lines in a block's text, without the newline that ends a fence. */
export function codeLineCount(code: string): number {
    return code.replace(/\n$/, '').split('\n').length;
}
