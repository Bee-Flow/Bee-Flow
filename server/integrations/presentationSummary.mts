/**
 * What a built deck is, in the words the presentation tools hand back to the
 * model: how many slides, which carry speaker notes, and which look it got.
 * The model checks its reply against this, so a deck where notes were asked
 * for but the cover has none says so instead of passing as complete.
 */

/** The part of renderPresentation's result this reads. */
export type BuiltDeck = {
    slideCount: number,
    houseStyle?: boolean,
    template?: string | null,
    deck?: { coverNotes?: string | null, slides?: Array<{ notes?: string | null }> } | null,
};

/** "2", "2–5", "1, 3–4": slide numbers as runs. */
function slideRuns(numbers: number[]): string {
    const runs: string[] = [];
    let start = numbers[0];
    let prev = numbers[0];
    for (const n of [...numbers.slice(1), Number.NaN]) {
        if (n === prev + 1) { prev = n; continue; }
        runs.push(start === prev ? String(start) : `${start}–${prev}`);
        start = n; prev = n;
    }
    return runs.join(', ');
}

const filled = (text: string | null | undefined): boolean => typeof text === 'string' && text.trim() !== '';

/** Which slides (1 = the cover) carry speaker notes, as a sentence. */
export function notesSentence(built: BuiltDeck): string {
    const deck = built.deck || {};
    const notes = [filled(deck.coverNotes), ...(deck.slides || []).map((s) => filled(s && s.notes))];
    const withNotes = notes.flatMap((has, i) => (has ? [i + 1] : []));
    const without = notes.flatMap((has, i) => (has ? [] : [i + 1]));
    if (!withNotes.length) return 'No slide has speaker notes.';
    if (!without.length) return 'Every slide has speaker notes, the cover included.';
    const missing = `${without.length === 1 ? 'slide' : 'slides'} ${slideRuns(without)}${without[0] === 1 ? ' (1 is the cover)' : ''}`;
    return `Speaker notes on ${withNotes.length === 1 ? 'slide' : 'slides'} ${slideRuns(withNotes)}; none on ${missing}. `
        + 'If the user asked for speaker notes, build the deck again with notes on those too (`coverNotes` for the cover).';
}

/** The look the deck got, as a sentence. */
export function lookSentence(built: BuiltDeck): string {
    if (built.template) return `Look: the template deck "${built.template}".`;
    return built.houseStyle ? 'Look: the organisation\'s house style.' : 'Look: the neutral theme.';
}

/** The whole summary: slides, notes, look. */
export function deckBuildSummary(built: BuiltDeck): string {
    const more = Math.max(0, built.slideCount - 1);
    return `${built.slideCount} slides (the cover and ${more} more). ${notesSentence(built)} ${lookSentence(built)}`;
}
