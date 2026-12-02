/**
 * The pending changes of one xlsx edit call. Operations read and splice part texts
 * here; nothing reaches the package until every operation of the call succeeded
 * and commit() runs, so a refused operation leaves the package exactly as it was.
 *
 *   draft.text(part)                  the current text (pending edits included)
 *   draft.splice(part, splices)       splices in the current text's offsets
 *   draft.addPart(name, text | bytes, { contentType, relationship })   a new XML part (or a
 *                                     picture's bytes); the relationship id is chosen now, so the
 *                                     caller can write it elsewhere
 *   draft.addRelationship(source, type, partName)   a relationship to a part that exists (id now)
 *   draft.removePart(name)            removed at commit, with its Override and relationships
 *   draft.relationships(source)       the package's plus the pending ones
 *   draft.commit()                    everything applied to the package
 *   draft.spans()                     per touched part, the changed spans in original offsets
 */
import { freshRelationshipId, relativeTarget, resolveTarget } from '../rels.mts';
import type { OoxmlPackage } from '../package.mts';
import { applySplices, parseXml, walkXml, type Splice, type XmlDocument } from '../xmlSpans.mts';
import { SpanTracker } from './spanMap.mts';

export interface DraftRelationship {
    id: string;
    type: string;
    partName: string | null;
    target: string;
    external: boolean;
}

interface AddedPart {
    text: string;
    /** A binary part (a picture); `text` is then empty. */
    bytes?: Uint8Array;
    contentType: string;
    relationship?: { source: string; type: string; id: string };
}

export class XlsxDraft {
    readonly pkg: OoxmlPackage;
    readonly #texts = new Map<string, string>();
    readonly #trackers = new Map<string, SpanTracker>();
    readonly #added = new Map<string, AddedPart>();
    readonly #removed = new Set<string>();
    readonly #docs = new Map<string, XmlDocument>();
    /** Relationships to parts that exist already (or are added), made after the parts at commit. */
    readonly #links: Array<{ source: string; type: string; partName: string; id: string }> = [];

    constructor(pkg: OoxmlPackage) {
        this.pkg = pkg;
    }

    /** The name as the package (or this draft) spells it. */
    resolve(name: string): string | undefined {
        if (this.#added.has(name)) return name;
        if (this.#removed.has(name)) return undefined;
        const resolved = this.pkg.resolvePart(name);
        return resolved && !this.#removed.has(resolved) ? resolved : undefined;
    }

    hasPart(name: string): boolean {
        return this.resolve(name) !== undefined;
    }

    partNames(): string[] {
        return [...this.pkg.partNames().filter((n) => !this.#removed.has(n)), ...this.#added.keys()];
    }

    text(name: string): string {
        const added = this.#added.get(name);
        if (added) return added.text;
        const part = this.resolve(name) ?? name;
        return this.#texts.get(part) ?? this.pkg.readText(part);
    }

    /** The span tree of the current text (cached until the part changes). */
    xml(name: string): XmlDocument {
        const part = this.resolve(name) ?? name;
        const cached = this.#docs.get(part);
        if (cached) return cached;
        const doc = parseXml(this.text(part), { partName: part });
        this.#docs.set(part, doc);
        return doc;
    }

    splice(name: string, splices: readonly Splice[]): string {
        if (!splices.length) return this.text(name);
        const added = this.#added.get(name);
        const part = added ? name : (this.resolve(name) ?? name);
        const next = applySplices(this.text(part), splices);
        this.#docs.delete(part);
        if (added) {
            added.text = next;
            return next;
        }
        let tracker = this.#trackers.get(part);
        if (!tracker) this.#trackers.set(part, (tracker = new SpanTracker()));
        tracker.apply(splices);
        this.#texts.set(part, next);
        return next;
    }

    relationships(source: string): DraftRelationship[] {
        const existing = this.#added.has(source) ? [] : this.pkg.relationships(source).map((r) => ({
            id: r.id, type: r.type, partName: r.partName, target: r.target, external: r.external,
        }));
        const pending: DraftRelationship[] = [];
        for (const [name, part] of this.#added) {
            const rel = part.relationship;
            if (rel && rel.source === source) pending.push({ id: rel.id, type: rel.type, partName: name, target: relativeTarget(source, name), external: false });
        }
        for (const link of this.#links) {
            if (link.source === source) pending.push({ id: link.id, type: link.type, partName: link.partName, target: relativeTarget(source, link.partName), external: false });
        }
        return [...existing.filter((r) => r.partName === null || !this.#removed.has(r.partName)), ...pending];
    }

    /** A relationship from `source` to a part (existing or added); its id is chosen now. */
    addRelationship(source: string, type: string, partName: string): string {
        const id = freshRelationshipId(this.relationships(source).map((r) => r.id));
        this.#links.push({ source, type, partName, id });
        return id;
    }

    /** A new XML part; returns the relationship id it will get from `relationship.source`. */
    addPart(name: string, data: string | Uint8Array, options: { contentType: string; relationship?: { source: string; type: string } }): string | undefined {
        if (typeof data === 'string') parseXml(data, { partName: name });
        const rel = options.relationship;
        const id = rel ? freshRelationshipId(this.relationships(rel.source).map((r) => r.id)) : undefined;
        const part: AddedPart = typeof data === 'string' ? { text: data, contentType: options.contentType } : { text: '', bytes: data, contentType: options.contentType };
        this.#added.set(name, { ...part, relationship: rel && id ? { ...rel, id } : undefined });
        return id;
    }

    removePart(name: string): void {
        const part = this.resolve(name);
        if (part) this.#removed.add(part);
    }

    /** True when the draft changes anything. */
    get changed(): boolean {
        return this.#texts.size > 0 || this.#added.size > 0 || this.#removed.size > 0 || this.#links.length > 0;
    }

    /** Every changed part is checked to be well-formed with the streaming walker (no tree, so a large sheet stays cheap). */
    commit(): void {
        for (const [part, text] of this.#texts) {
            if (this.#removed.has(part) || text === this.pkg.readText(part)) continue;
            walkXml(text, {}, { partName: part });
            this.pkg.replaceText(part, text, { verify: false });
        }
        for (const part of this.#removed) this.pkg.removePart(part);
        for (const [name, part] of this.#added) {
            this.pkg.addPart(name, part.bytes ? Buffer.from(part.bytes) : part.text, { contentType: part.contentType, relationship: part.relationship });
        }
        for (const link of this.#links) this.pkg.addRelationship(link.source, { type: link.type, target: link.partName, id: link.id });
    }

    spans(): Record<string, Array<{ start: number; end: number }>> {
        const out: Record<string, Array<{ start: number; end: number }>> = {};
        for (const [part, tracker] of this.#trackers) if (!this.#removed.has(part)) out[part] = tracker.spans();
        return out;
    }
}

/** A relationship target resolved from `source`, or null when it points outside the package. */
export function targetOf(source: string, target: string): string | null {
    try {
        return resolveTarget(source, target);
    } catch {
        return null;
    }
}
