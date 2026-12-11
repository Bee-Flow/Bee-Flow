/**
 * The budgets an app definition is measured against: per screen, not for the whole app.
 *
 * Four settings of this installation, each a whole number, 0 = unlimited:
 *
 *   STUDIO_APP_SCREEN_MAX_NODES      sections and components on one screen        (500)
 *   STUDIO_APP_SCREEN_MAX_BYTES      bytes of one screen as stored JSON           (512 KiB)
 *   STUDIO_APP_MAX_SCREENS           screens in one app                           (300)
 *   STUDIO_APP_MAX_DEFINITION_BYTES  bytes of the whole app as stored JSON        (8 MiB)
 *
 * The defaults are BUDGET_DEFAULTS below; componentSpecs/limits.js carries them as MAX_SCREEN_NODES,
 * MAX_SCREEN_BYTES and MAX_SCREENS, so the editor's catalogue snapshot has them. The app is still
 * stored, checked and served as one document, and the editor saves it whole through the JSON
 * parser's 20 MB limit (runBodyLimit.mts APP_JSON_LIMIT_BYTES), so the whole document keeps a
 * ceiling of its own (definitionByteCeiling), well below that limit; the store and the save
 * routes check it.
 *
 * A limit decides whether a definition is valid, and it may differ per installation, so every
 * refusal is a sentence that names the limit and the setting: an import, a template or a save above
 * this installation's own limit says why and what to change.
 *
 * Read on every call: a test sets the environment per case.
 */

import { createRequire } from 'node:module';
import { envInt } from '../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as {
    HttpError: new (status: number, code: string, message: string) => Error & { status: number; code: string };
};

type Obj = Record<string, unknown>;

/** The defaults; componentSpecs/limits.js reads them from here. */
export const BUDGET_DEFAULTS = Object.freeze({ screenNodes: 500, screenBytes: 512 * 1024, screens: 300, documentBytes: 8 * 1024 * 1024 });

/** The setting behind each budget, named in every refusal. */
export const BUDGET_ENV = Object.freeze({
    screenNodes: 'STUDIO_APP_SCREEN_MAX_NODES',
    screenBytes: 'STUDIO_APP_SCREEN_MAX_BYTES',
    screens: 'STUDIO_APP_MAX_SCREENS',
    documentBytes: 'STUDIO_APP_MAX_DEFINITION_BYTES',
});

export type AppBudgets = { screenNodes: number; screenBytes: number; screens: number; documentBytes: number };
export type BudgetProblem = { code: string; path: string; message: string; hint: string };

const unlimited = (n: number): number => (n === 0 ? Infinity : n);

/** This installation's budgets; Infinity where the setting is 0. */
export function appBudgets(): AppBudgets {
    return {
        screenNodes: unlimited(envInt(BUDGET_ENV.screenNodes, BUDGET_DEFAULTS.screenNodes, { min: 0 })),
        screenBytes: unlimited(envInt(BUDGET_ENV.screenBytes, BUDGET_DEFAULTS.screenBytes, { min: 0 })),
        screens: unlimited(envInt(BUDGET_ENV.screens, BUDGET_DEFAULTS.screens, { min: 0 })),
        documentBytes: unlimited(envInt(BUDGET_ENV.documentBytes, BUDGET_DEFAULTS.documentBytes, { min: 0 })),
    };
}

/** The ceiling of the whole stored document (STUDIO_APP_MAX_DEFINITION_BYTES); Infinity when unlimited. */
export function definitionByteCeiling(b: AppBudgets = appBudgets()): number {
    return b.documentBytes;
}

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Sections and components on one screen, counting stops just past `stopAbove`. */
export function countScreenNodes(screen: unknown, stopAbove = Infinity): number {
    if (!isObj(screen) || !Array.isArray(screen.sections)) return 0;
    let total = 0;
    const stack: unknown[][] = [];
    for (const section of screen.sections) {
        if (!isObj(section)) continue;
        total += 1;
        if (Array.isArray(section.children)) stack.push(section.children);
    }
    while (stack.length) {
        const list = stack.pop() as unknown[];
        for (const node of list) {
            if (!isObj(node)) continue;
            total += 1;
            if (total > stopAbove) return total;
            if (Array.isArray(node.children)) stack.push(node.children);
        }
    }
    return total;
}

/** Bytes of one screen as stored JSON. */
export function screenBytes(screen: unknown): number {
    return Buffer.byteLength(JSON.stringify(screen ?? null), 'utf8');
}

const kib = (n: number): string => `${Math.ceil(n / 1024)} KB`;

function screenLabel(screen: unknown, i: number): string {
    const name = isObj(screen) && typeof screen.name === 'string' && screen.name.trim() ? screen.name.trim().slice(0, 60) : '';
    return name ? `Screen "${name}"` : `Screen ${i + 1}`;
}

/** The sentence for a screen with too many sections and components. */
export function screenNodesSentence(label: string, count: number, max: number): string {
    return `${label} has ${count} sections and components, which exceeds this installation's limit of ${max} per screen (${BUDGET_ENV.screenNodes}).`;
}

/** The sentence for a screen that is too large. */
export function screenBytesSentence(label: string, bytes: number, max: number): string {
    return `${label} is ${kib(bytes)}, which exceeds this installation's limit of ${kib(max)} per screen (${BUDGET_ENV.screenBytes}).`;
}

/** The sentence for an app with too many screens. */
export function screenCountSentence(count: number, max: number): string {
    return `The app has ${count} screens, which exceeds this installation's limit of ${max} (${BUDGET_ENV.screens}).`;
}

/**
 * Every budget the definition is over, as validation findings (validate.js pushes them as errors).
 * Empty when it fits.
 */
export function budgetProblems(def: unknown, b: AppBudgets = appBudgets()): BudgetProblem[] {
    const screens = isObj(def) && Array.isArray(def.screens) ? def.screens : [];
    const out: BudgetProblem[] = [];
    if (screens.length > b.screens) {
        out.push({ code: 'shape.too_many_screens', path: 'screens', message: screenCountSentence(screens.length, b.screens), hint: `Merge or remove screens, or raise ${BUDGET_ENV.screens}.` });
    }
    screens.forEach((screen, i) => {
        const label = screenLabel(screen, i);
        const nodes = countScreenNodes(screen, b.screenNodes);
        if (nodes > b.screenNodes) {
            out.push({ code: 'screen.too_many_nodes', path: `screens[${i}]`, message: screenNodesSentence(label, nodes, b.screenNodes), hint: `Move part of the screen to a screen of its own, or raise ${BUDGET_ENV.screenNodes}.` });
        }
        if (Number.isFinite(b.screenBytes)) {
            const bytes = screenBytes(screen);
            if (bytes > b.screenBytes) {
                out.push({ code: 'screen.too_large', path: `screens[${i}]`, message: screenBytesSentence(label, bytes, b.screenBytes), hint: `Trim large static values (bind data from a table instead of inlining it), or raise ${BUDGET_ENV.screenBytes}.` });
            }
        }
    });
    return out;
}

/**
 * Refuse a definition over a budget before it is stored: a 422 with the first sentence. The paths
 * that store without validating (an import, a template, a Solution) come through the store's
 * create, which calls this.
 */
export function assertWithinBudgets(def: unknown): void {
    const [first] = budgetProblems(def);
    if (first) throw new HttpError(422, 'app_over_budget', first.message);
}
