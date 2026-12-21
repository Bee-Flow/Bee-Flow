/**
 * The "What changed" card of the last turn after a reload. A live turn computes it from the draft
 * before and after (useBuilderTurn, draftDiff.ts); the saved conversation keeps the ids that turn
 * added and changed on its reply (server usecases/ai/appStudioBuilder/turnRecord.mts), and the card
 * resolves them against the draft as it is now. Null when the last reply changed nothing, or
 * carries no record of it (a conversation saved before this existed).
 */
import { savedDesignAreas } from '@shared/appDefinition/designChanges.mts';
import type { BuilderMessage } from '@/hooks/builderStream';
import type { AppDefinition } from '../inspector/appDefinition';
import type { DraftDiff, TurnChange } from './WhatChanged';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Every screen, section, component and action id of the draft as it is now. */
function idsOf(definition: AppDefinition): Set<string> {
    const out = new Set<string>();
    const walk = (nodes: unknown): void => {
        for (const n of Array.isArray(nodes) ? nodes.filter(isObj) : []) {
            if (typeof n.id === 'string') out.add(n.id);
            walk(n.children);
        }
    };
    const def: { screens?: unknown; actions?: unknown } = definition;
    for (const screen of Array.isArray(def.screens) ? def.screens.filter(isObj) : []) {
        if (typeof screen.id === 'string') out.add(screen.id);
        for (const section of Array.isArray(screen.sections) ? screen.sections.filter(isObj) : []) {
            if (typeof section.id === 'string') out.add(section.id);
            walk(section.children);
        }
    }
    for (const id of Object.keys(isObj(def.actions) ? def.actions : {})) out.add(id);
    return out;
}

/** The ids of a saved list that are still in the draft: one removed or undone since is left out. */
const idList = (v: unknown, now: Set<string>): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && now.has(x)) : []);

function latestReply(messages: readonly BuilderMessage[]) {
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role === 'assistant') return messages[i];
    }
}

export function restoredTurnChange(messages: readonly BuilderMessage[], definition: AppDefinition | null | undefined): TurnChange | null {
    if (!definition) return null;
    const changes = latestReply(messages)?.changes as { added?: unknown; changed?: unknown; areas?: unknown; menu?: unknown } | undefined;
    if (!changes || typeof changes !== 'object') return null;
    const now = idsOf(definition);
    const diff: DraftDiff = { addedIds: new Set(idList(changes.added, now)), changedIds: new Set(idList(changes.changed, now)) };
    const { menu } = changes;
    if (menu === 'menu' || menu === 'order' || menu === 'both') diff.menu = menu;
    const areas = savedDesignAreas(changes.areas);
    if (areas.length) diff.areas = areas;
    return diff.menu || areas.length || diff.addedIds.size || diff.changedIds.size ? { diff, finalDef: definition } : null;
}
