// Guard spans use Python code points. Bee Flow slices the original string by
// UTF-16 code unit. Build one index per matching text, only if it needs one.
type Span = { offset: number; length: number };
type GuardRanges = {
    entities: Span[];
    customEntities?: Span[];
    processedChars: number | null;
    totalChars: number | null;
};
type Candidate = { text_idx: number; start: number; end: number };

function indexOfPoints(text: string): Uint32Array | undefined {
    if (!/[\u{10000}-\u{10ffff}]/u.test(text)) return undefined;
    const offsets = new Uint32Array(text.length + 1);
    let point = 0;
    let unit = 0;
    for (const ch of text) {
        unit += ch.length;
        offsets[++point] = unit;
    }
    return offsets.subarray(0, point + 1);
}

function unitAt(offsets: Uint32Array, point: number): number {
    const unit = offsets[point];
    if (unit === undefined) throw new RangeError('Guard range outside input');
    return unit;
}

// Only the new response objects owned by guardClient are modified, before
// window offsets are added, local matches merged or results cached.
export function translateGuardSpans(text: string, result: GuardRanges): void {
    const { entities, customEntities, processedChars, totalChars } = result;
    if (!entities.length && !customEntities?.length && processedChars === null && totalChars === null) return;
    const offsets = indexOfPoints(text);
    if (!offsets) return;
    // A degraded scan can report a covered prefix even with zero matches.
    if (processedChars !== null) result.processedChars = unitAt(offsets, processedChars);
    if (totalChars !== null) result.totalChars = unitAt(offsets, totalChars);
    for (const group of [entities, customEntities]) {
        if (!group) continue;
        for (const hit of group) {
            const start = unitAt(offsets, hit.offset);
            const end = unitAt(offsets, hit.offset + hit.length);
            hit.offset = start;
            hit.length = end - start;
        }
    }
}

export function translateProbeSpans(texts: string[], candidates: Candidate[]): void {
    if (!candidates.length) return;
    const indexes = texts.map(indexOfPoints);
    for (const hit of candidates) {
        const offsets = indexes[hit?.text_idx];
        if (!offsets) continue;
        hit.start = unitAt(offsets, hit.start);
        hit.end = unitAt(offsets, hit.end);
    }
}

/** Move a slice boundary back one unit when it falls inside a surrogate pair. */
export function windowBoundary(text: string, index: number): number {
    return (text.codePointAt(index - 1) ?? 0) > 0xffff ? index - 1 : index;
}
