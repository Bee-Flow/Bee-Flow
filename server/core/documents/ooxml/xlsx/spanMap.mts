/**
 * Where a text that was spliced several times differs from its original: the
 * changed spans in ORIGINAL offsets, kept up to date as splice batches (each in the
 * offsets of the text at that moment) are applied. Edits of one call can change the
 * same part again and again; the tests then check that everything outside these
 * spans is still the original text, byte for byte.
 *
 *   const tracker = new SpanTracker();
 *   tracker.apply(splices)      the splices of one applySplices call, in current offsets
 *   tracker.spans()             [{ start, end }] in original offsets, sorted, disjoint
 */
import type { Splice } from '../xmlEdit.mts';

interface Edit {
    /** Range in the original text. */
    o0: number;
    o1: number;
    /** Range of its replacement in the current text. */
    c0: number;
    c1: number;
}

interface Cluster {
    cs: number;
    ce: number;
    /** Characters the splices of the cluster add (negative when they remove). */
    grow: number;
}

function clustersOf(edits: Edit[], splices: readonly Splice[]): Cluster[] {
    const items = [
        ...edits.map((e) => ({ s: e.c0, e: e.c1, grow: 0 })),
        ...splices.map((s) => ({ s: s.start, e: s.end, grow: s.text.length - (s.end - s.start) })),
    ].sort((a, b) => a.s - b.s || a.e - b.e);
    const out: Cluster[] = [];
    for (const item of items) {
        const last = out[out.length - 1];
        if (last && item.s <= last.ce) {
            last.ce = Math.max(last.ce, item.e);
            last.grow += item.grow;
        } else {
            out.push({ cs: item.s, ce: item.e, grow: item.grow });
        }
    }
    return out;
}

export class SpanTracker {
    #edits: Edit[] = [];

    /** The original offset of current offset `p` outside every edit (or at an edit's edge). */
    #toOriginal(p: number, side: 'start' | 'end'): number {
        let delta = 0;
        for (const e of this.#edits) {
            if (side === 'start' && p === e.c0) return e.o0;
            if (side === 'end' && p === e.c1) return e.o1;
            if (e.c1 > p) break;
            delta += (e.c1 - e.c0) - (e.o1 - e.o0);
        }
        return p - delta;
    }

    apply(splices: readonly Splice[]): void {
        if (!splices.length) return;
        const merged: Edit[] = [];
        for (const cluster of clustersOf(this.#edits, splices)) {
            const o0 = this.#toOriginal(cluster.cs, 'start');
            const o1 = this.#toOriginal(cluster.ce, 'end');
            merged.push({ o0, o1, c0: cluster.cs, c1: cluster.ce + cluster.grow });
        }
        let delta = 0;
        for (const e of merged) {
            const length = e.c1 - e.c0;
            e.c0 = e.o0 + delta;
            e.c1 = e.c0 + length;
            delta += length - (e.o1 - e.o0);
        }
        this.#edits = merged;
    }

    spans(): Array<{ start: number; end: number }> {
        return this.#edits.map((e) => ({ start: e.o0, end: e.o1 }));
    }
}
