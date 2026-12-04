/**
 * Filling in together, the pure half (the web's documents/fill/projectFillModel.ts):
 * who can be asked, the line under each field (who filled it in, who was
 * asked), which fields are asked of the reader, and the one thing to do next.
 */

import type { TranslateFn } from '@/core/i18n';

import { isOpenRequest, type FilledBy, type FillTeam, type ValueRequest } from '../api/fillReaders';
import type { ProjectPeople } from '../api/templateFill';

export interface Colleague {
    id: string;
    name: string;
}
type Values = Record<string, unknown>;

const isBlank = (v: unknown): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** The project's people who may edit it (owner and editors), without the reader. */
export function colleaguesOf(people: ProjectPeople | undefined, meId: string | null): Colleague[] {
    if (!people) return [];
    const ids = new Set<string>();
    if (people.ownerId) ids.add(people.ownerId);
    for (const id of people.editors) ids.add(id);
    if (meId) ids.delete(meId);
    return [...ids].map((id) => ({ id, name: people.names[id] || id })).sort((a, b) => a.name.localeCompare(b.name));
}

/** A person's name as this reader sees it: "you" for themselves. */
export function nameFor(people: ProjectPeople | undefined, meId: string | null, id: string, t: TranslateFn): string {
    if (id === meId) return t('doc_value_requests.you', 'you');
    return people?.names[id] || t('doc_value_requests.someone', 'a colleague');
}

export interface FieldHint {
    text: string;
    asked: boolean;
}

/** One line per field: who is waited for (or who asked the reader), otherwise who filled it in. */
export function fieldHints(
    { requests, filledBy, meId = null }: { requests: ValueRequest[]; filledBy: FilledBy; meId?: string | null },
    name: (id: string) => string,
    t: TranslateFn,
): Record<string, FieldHint> {
    const hints: Record<string, FieldHint> = {};
    for (const [key, who] of Object.entries(filledBy)) {
        const text =
            who.via === 'ai'
                ? t('doc_value_requests.filled_by_ai', 'Filled in by {name}, with Bee', { name: name(who.userId) })
                : t('doc_value_requests.filled_by', 'Filled in by {name}', { name: name(who.userId) });
        hints[key] = { text, asked: false };
    }
    const askedOf: Record<string, string[]> = {};
    const askedBy: Record<string, string[]> = {};
    for (const r of requests.filter(isOpenRequest)) {
        const mine = !!meId && r.assigneeId === meId;
        for (const key of r.fields) ((mine ? askedBy : askedOf)[key] ||= []).push(name(mine ? r.requestedBy : r.assigneeId));
    }
    const list = (names: string[]) => [...new Set(names)].join(', ');
    for (const [key, names] of Object.entries(askedOf)) {
        if (!filledBy[key]) hints[key] = { text: t('doc_value_requests.asked_of', 'Asked of {names}', { names: list(names) }), asked: true };
    }
    for (const [key, names] of Object.entries(askedBy)) {
        if (!filledBy[key]) hints[key] = { text: t('doc_value_requests.asked_by', '{names} is waiting for this', { names: list(names) }), asked: true };
    }
    return hints;
}

/** The fields colleagues asked this reader for that still have no value, in the order they were asked. */
export function askedOfMe(requests: ValueRequest[], meId: string | null, values: Values): string[] {
    if (!meId) return [];
    const keys = requests.filter((r) => isOpenRequest(r) && r.assigneeId === meId).flatMap((r) => r.fields);
    return [...new Set(keys)].filter((key) => isBlank(values[key]));
}

export type GuideStep =
    | { kind: 'readOnly' }
    | { kind: 'done' }
    | { kind: 'asked'; count: number }
    | { kind: 'missing'; count: number; waiting: number }
    | { kind: 'remarks'; count: number }
    | { kind: 'check' }
    | { kind: 'finish'; checked: boolean };

export interface GuideInput {
    editable: boolean;
    finished: boolean;
    missing: string[];
    team: FillTeam;
    meId: string | null;
    values: Values;
    checkAhead: boolean;
}

export function guideStep({ editable, finished, missing, team, meId, values, checkAhead }: GuideInput): GuideStep {
    if (!editable) return { kind: 'readOnly' };
    if (finished) return { kind: 'done' };
    const mine = askedOfMe(team.requests, meId, values);
    if (mine.length) return { kind: 'asked', count: mine.length };
    if (missing.length) {
        const others = new Set(team.requests.filter((r) => isOpenRequest(r) && r.assigneeId !== meId).flatMap((r) => r.fields));
        return { kind: 'missing', count: missing.length, waiting: missing.filter((key) => others.has(key)).length };
    }
    const remarks = team.review?.findings.length ?? 0;
    if (remarks) return { kind: 'remarks', count: remarks };
    return checkAhead ? { kind: 'check' } : { kind: 'finish', checked: !!team.review };
}
