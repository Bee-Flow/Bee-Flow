/** Keep a saved input tied to the trigger that produced it, even after reordering roots. */
import { canonicalHash } from './recordedReads.mts';

type Node = Record<string, unknown> & { id: string };
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const node = (v: unknown): v is Node => object(v) && typeof v.id === 'string' && v.id.length > 0;

function triggerFor(definition: unknown, id?: string | null): Node | null {
    if (!object(definition)) return null;
    const primary = node(definition.trigger) ? definition.trigger : null;
    if (!id || id === primary?.id) return primary;
    const triggers = Array.isArray(definition.triggers) ? definition.triggers.filter(node) : [];
    return triggers.find(t => t.id === id) ?? null;
}

export function matchingTrigger(then: unknown, now: unknown, rootStepId?: string | null): string | null {
    const source = triggerFor(then, rootStepId);
    if (!source) return null;
    const target = triggerFor(now, source.id);
    if (!target || target.kind !== source.kind) return null;
    if (source.kind === 'app_event' && canonicalHash(source.appEvent) !== canonicalHash(target.appEvent)) return null;
    return target.id;
}
