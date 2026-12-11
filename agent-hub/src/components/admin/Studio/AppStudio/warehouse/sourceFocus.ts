// Which source the Sources tab opens with: a link elsewhere (a connector that loads, in the table
// designer) asks for its source before it switches to the tab, and the tab takes the request once
// when it opens. No request is left behind for a later visit.

let pending: string | null = null;

/** Ask the Sources tab to open with this source selected and its panel open. */
export function focusSource(sourceId: string): void {
    pending = sourceId;
}

/** The source asked for, once: the next call answers null. */
export function takeSourceFocus(): string | null {
    const id = pending;
    pending = null;
    return id;
}
