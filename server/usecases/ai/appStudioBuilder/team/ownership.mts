/**
 * Who may write which part of an app during a team run. One registry per run, kept by the
 * coordinator; every agent's write is checked against it on the server, before it counts.
 *
 * A claim names what an agent may write:
 *
 *   app            the app's own settings (name, look, navigation, variables, roles, ...)
 *   order          the list and order of the screens
 *   screen:<id>    one screen with everything on it
 *   action:<id>    one action
 *   model:*        the data model, its rows and datasets
 *   code:*         the code files, with their build and the declared code components
 *   tests:*        the saved tests
 *
 * The parts of the definition are those of appStudio/definitionParts.mts, so a claim is exactly
 * what a save names. The rules:
 *
 *   - a part handed to an agent is that agent's until the run ends;
 *   - `app` and `order` are the coordinator's, and so is every part that existed before the run
 *     and was handed to nobody;
 *   - an action that does not exist yet becomes the agent's that makes it first (others then
 *     refer to it by id); a new screen changes `order`, so only the coordinator adds one;
 *   - a write to anything else is refused with a sentence that names the owner, and the refusal
 *     is kept as a request for the coordinator.
 *
 * Pure: no database, no I/O.
 */

import { ACTION_PREFIX, APP_PART, ORDER_PART, SCREEN_PREFIX, partHash, splitDefinition } from '../../../../appStudio/definitionParts.mts';

export type Claim = string;
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export const COORDINATOR = 'coordinator';
export const MODEL_CLAIM = 'model:*';
export const CODE_CLAIM = 'code:*';
export const TESTS_CLAIM = 'tests:*';

/** The keys of the `app` part the code tools write (the build pin and the declared components). */
export const CODE_APP_KEYS: readonly string[] = Object.freeze(['code', 'codeComponents']);

/**
 * The keys of the `app` part nobody writes on purpose: the schema version follows from what the
 * whole definition uses (a section with a name needs a newer one), and every save works it out
 * again. A change of it is no write to the app's settings and needs no claim.
 */
export const DERIVED_APP_KEYS: readonly string[] = Object.freeze(['schemaVersion']);

/** The `app` part without its derived keys: what an agent's own change of it is compared on. */
export function ownAppPart(part: unknown): Obj {
    if (!isObj(part)) return {};
    return Object.fromEntries(Object.entries(part).filter(([key]) => !DERIVED_APP_KEYS.includes(key)));
}


/** A refused write, as the tool result the agent's model reads. */
export interface OwnershipRefusal {
    error: string;
    code: 'not_your_part';
    part: Claim;
    owner: string;
    _fixHint: string;
}

/** The claim a wildcard owner holds for `claim` ("model:tbl_x" is under "model:*"); null for a definition part. */
function groupOf(claim: Claim): Claim | null {
    for (const group of [MODEL_CLAIM, CODE_CLAIM, TESTS_CLAIM]) {
        if (claim === group || claim.startsWith(group.slice(0, -1))) return group;
    }
    return null;
}

export class Ownership {
    private readonly owners = new Map<Claim, string>();
    private readonly titles = new Map<string, string>([[COORDINATOR, 'the coordinator']]);
    /** The parts the app had when the run started: a part outside it is new. */
    private existing = new Set<string>();

    constructor(startDefinition?: unknown) {
        this.owners.set(APP_PART, COORDINATOR);
        this.owners.set(ORDER_PART, COORDINATOR);
        if (startDefinition !== undefined) this.start(startDefinition);
    }

    /** The app as the run found it: its parts exist, and those handed to nobody are the coordinator's. */
    start(definition: unknown): void {
        this.existing = new Set(splitDefinition(definition).keys());
    }

    /** Hand these claims to an agent. A claim someone already holds stays theirs and is answered. */
    assign(agentId: string, title: string, claims: readonly Claim[]): Claim[] {
        this.titles.set(agentId, title);
        const taken: Claim[] = [];
        for (const claim of claims) {
            // The coordinator hands out what it holds, except the app's own settings and the list of screens.
            const held = this.owners.get(claim);
            const fixed = claim === APP_PART || claim === ORDER_PART;
            if (held && held !== agentId && (held !== COORDINATOR || fixed)) taken.push(claim);
            else this.owners.set(claim, agentId);
        }
        return taken;
    }

    /** The agent that may write `claim`; null for a part that does not exist yet and was handed to nobody. */
    ownerOf(claim: Claim): string | null {
        const exact = this.owners.get(claim);
        if (exact) return exact;
        const group = groupOf(claim);
        if (group) return this.owners.get(group) ?? COORDINATOR;
        return this.existing.has(claim) ? COORDINATOR : null;
    }

    owns(agentId: string, claim: Claim): boolean {
        return this.ownerOf(claim) === agentId;
    }

    claimsOf(agentId: string): Claim[] {
        return [...this.owners].filter(([, owner]) => owner === agentId).map(([claim]) => claim);
    }

    titleOf(agentId: string): string {
        return this.titles.get(agentId) ?? agentId;
    }

    /**
     * Who stands in the way of `agentId` writing `claim`: null when the part is the agent's, or
     * is new and may become the agent's (a new action for anyone; a new screen only for the
     * coordinator, since it changes the order of the screens). Changes nothing.
     */
    refusedOwner(agentId: string, claim: Claim): string | null {
        const owner = this.ownerOf(claim);
        if (owner === agentId) return null;
        if (owner) return owner;
        return claim.startsWith(ACTION_PREFIX) || agentId === COORDINATOR ? null : COORDINATOR;
    }

    /** A new part becomes the agent's that made it (after its write passed `refusedOwner`). */
    claimNew(agentId: string, claim: Claim): void {
        if (!this.ownerOf(claim)) this.owners.set(claim, agentId);
    }
}

/** What changed between two versions of the `app` part: the code keys, the rest, or both. */
function appPartClaims(before: unknown, after: unknown): Claim[] {
    const a = isObj(before) ? before : {};
    const b = isObj(after) ? after : {};
    const out = new Set<Claim>();
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (DERIVED_APP_KEYS.includes(key) || partHash(a[key]) === partHash(b[key])) continue;
        out.add(CODE_APP_KEYS.includes(key) ? CODE_CLAIM : APP_PART);
    }
    return [...out];
}

/** The claims a change of the definition needs: one per part that differs between `before` and `after`. */
export function changedClaims(before: unknown, after: unknown): Claim[] {
    const was = splitDefinition(before);
    const now = splitDefinition(after);
    const out: Claim[] = [];
    for (const part of new Set([...was.keys(), ...now.keys()])) {
        if (partHash(was.get(part)) === partHash(now.get(part)) && was.has(part) === now.has(part)) continue;
        if (part === APP_PART) out.push(...appPartClaims(was.get(part), now.get(part)));
        else out.push(part);
    }
    return out;
}

const GROUP_LABELS: Readonly<Record<string, string>> = Object.freeze({
    [MODEL_CLAIM]: 'the data model (tables, fields, rows, datasets)',
    [CODE_CLAIM]: 'the code files and code components',
    [TESTS_CLAIM]: 'the saved tests',
});

function screenLabel(id: string, def: unknown): string {
    const screens = isObj(def) && Array.isArray(def.screens) ? def.screens.filter(isObj) : [];
    const name = screens.find((s) => s.id === id)?.name;
    return typeof name === 'string' && name ? `the screen "${name}" (${id})` : `the screen ${id}`;
}

/** A claim in words a model and a person read: the screen by its name, an action by its id. */
export function claimLabel(claim: Claim, def: unknown): string {
    if (claim === APP_PART) return 'the app settings (name, look, navigation, variables)';
    if (claim === ORDER_PART) return 'the list and order of the screens';
    const group = groupOf(claim);
    if (group) return GROUP_LABELS[group];
    if (claim.startsWith(SCREEN_PREFIX)) return screenLabel(claim.slice(SCREEN_PREFIX.length), def);
    if (claim.startsWith(ACTION_PREFIX)) return `the action ${claim.slice(ACTION_PREFIX.length)}`;
    return claim;
}

/** The refusal an agent reads when it wrote a part that is not its own. */
export function ownershipRefusal(reg: Ownership, claim: Claim, owner: string, def: unknown): OwnershipRefusal {
    const who = reg.titleOf(owner);
    return {
        error: `Not applied: ${claimLabel(claim, def)} belongs to ${who}, not to you. Nothing of this call was kept.`,
        code: 'not_your_part',
        part: claim,
        owner: who,
        _fixHint: 'Change only the parts in your own list. When the app needs this change, call app_ask_coordinator with what is needed and why, then go on with your own part; do not try this call again.',
    };
}

/**
 * Check a change of the definition against the registry for `agentId`: null when every part it
 * touched is the agent's (a new action then becomes the agent's), else the refusal for the first
 * part that is not; a refused change claims nothing.
 */
export function checkChange(reg: Ownership, agentId: string, before: unknown, after: unknown): OwnershipRefusal | null {
    const claims = changedClaims(before, after);
    for (const claim of claims) {
        const owner = reg.refusedOwner(agentId, claim);
        if (owner) return ownershipRefusal(reg, claim, owner, before);
    }
    for (const claim of claims) reg.claimNew(agentId, claim);
    return null;
}
