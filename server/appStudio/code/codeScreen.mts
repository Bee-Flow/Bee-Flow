/**
 * A code screen: a whole screen written as code, inside the app's shell (definition version 5).
 *
 * It is a real entry of `definition.screens`, so the navigation, the roles (`visibleToRoles` on the
 * screen) and every walk that reads screens keep working: `kind: 'code'`, one section, and in it
 * one `code_component` node that fills the screen. Everything the component reads, emits or opens
 * is that node's wiring, checked like any placed code component (validate/codeComponentChecks.mts).
 *
 *   { id: 'scr_…', name: 'Planning', kind: 'code', maxWidth: 'full',
 *     sections: [{ id: 'sec_…', style: { height: 'fill' },
 *                  children: [{ id: 'cmp_…', type: 'code_component', style: { span: 12, height: 'fill' },
 *                               props: { component: 'Planning', values: { … }, events: { … } } }] }] }
 *
 * Rules (checkCodeScreens):
 *   screen.code_shape    a code screen holds exactly one section with exactly one code_component
 *   screen.code_public   a code screen is never on a public page (entry screen or screenIds)
 * The phone draws no code: it shows "Open on the web" on a code screen
 * (mobile/src/features/apps/model/appDefinition.ts).
 */

import { createRequire } from 'node:module';
import { isComponentName, isObject } from './codeComponents.mts';

const nodeRequire = createRequire(import.meta.url);
const { newId } = nodeRequire('../componentSpecs/ids.js') as { newId: (kind: string) => string };

type Obj = Record<string, unknown>;
type Finding = { code: string; severity: string; path: string; message: string; hint: string };

export const CODE_SCREEN_KIND = 'code';

export const isCodeScreen = (screen: unknown): screen is Obj => isObject(screen) && screen.kind === CODE_SCREEN_KIND;

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The one code_component node of a code screen, or null when the screen does not have that shape. */
export function codeScreenNode(screen: unknown): Obj | null {
    if (!isCodeScreen(screen)) return null;
    const sections = listOf(screen.sections);
    if (sections.length !== 1 || !isObject(sections[0])) return null;
    const children = listOf(sections[0].children);
    if (children.length !== 1 || !isObject(children[0]) || children[0].type !== 'code_component') return null;
    return children[0];
}

/** The ids of the screens a public page shows: its entry screen and publicAccess.screenIds. */
export function publicScreenIds(def: Obj): Set<string> {
    const pa = isObject(def.publicAccess) ? def.publicAccess : {};
    const ids = listOf(pa.screenIds).filter((s): s is string => typeof s === 'string');
    if (typeof pa.entryScreenId === 'string') ids.push(pa.entryScreenId);
    return new Set(ids);
}

/** The validator's findings about the code screens of `def`. */
export function checkCodeScreens(def: Obj, pushE: (f: Finding) => void): void {
    const pub = publicScreenIds(def);
    listOf(def.screens).forEach((screen, si) => {
        if (!isCodeScreen(screen)) return;
        const path = `screens[${si}]`;
        if (!codeScreenNode(screen)) {
            pushE({
                code: 'screen.code_shape', severity: 'error', path,
                message: 'A code screen holds exactly one section with one code component in it.',
                hint: 'Make the screen again with app_code_screen, or set its kind back to a page.',
            });
        }
        if (typeof screen.id === 'string' && pub.has(screen.id)) {
            pushE({
                code: 'screen.code_public', severity: 'error', path,
                message: 'A code screen cannot be on a public page: it is shown only inside the app, to people who are signed in.',
                hint: 'Take the screen off the public page (app_set_public_access), or show the content with catalogue components.',
            });
        }
    });
}

/** The wiring app_code_screen sets on the screen's node: only the parts the call names. */
const NODE_PARTS = ['values', 'events', 'queries', 'vars', 'targets'] as const;

export type CodeScreenArgs = {
    screenId?: unknown; name?: unknown; component?: unknown; icon?: unknown; description?: unknown;
    showInNav?: unknown; visibleToRoles?: unknown; values?: unknown; events?: unknown; queries?: unknown; vars?: unknown; targets?: unknown;
};

function roleList(v: unknown): string[] | null {
    return Array.isArray(v) && v.every((r) => typeof r === 'string') ? (v as string[]) : null;
}

/** The screen keys a call sets (name, icon, description, showInNav, visibleToRoles), or a problem. */
function screenKeys(a: CodeScreenArgs): { keys: Obj } | { error: string } {
    const out: Obj = {};
    if (a.name !== undefined) {
        if (typeof a.name !== 'string' || !a.name.trim()) return { error: 'name is the screen name a person sees in the navigation.' };
        out.name = a.name.trim();
    }
    for (const key of ['icon', 'description'] as const) if (typeof a[key] === 'string') out[key] = a[key];
    if (typeof a.showInNav === 'boolean') out.showInNav = a.showInNav;
    if (a.visibleToRoles !== undefined) {
        const roles = roleList(a.visibleToRoles);
        if (!roles) return { error: 'visibleToRoles is a list of role keys.' };
        out.visibleToRoles = roles;
    }
    return { keys: out };
}

/**
 * The definition with a code screen added (no screenId) or changed (screenId of a code screen).
 * Pure: `def` is not touched. Answers the new definition and the ids, or a problem sentence.
 */
type Problem = { error: string; _fixHint?: string };

function codeNode(component: unknown) {
    return { id: newId('component'), type: 'code_component', props: { component, enabled: true }, style: { span: 12, height: 'fill' } };
}

/** An explicit id can reuse an empty page. Keep references, roles, triggers and navigation intact. */
function fillEmptyPage(screen: Obj, component: unknown): boolean {
    if (component === undefined || (screen.kind && screen.kind !== 'page')) return false;
    const sections = listOf(screen.sections);
    if (sections.length !== 1 || !isObject(sections[0])) return false;
    const section = sections[0];
    if (!Array.isArray(section.children) || section.children.length) return false;
    screen.kind = CODE_SCREEN_KIND;
    screen.maxWidth = 'full';
    section.style = { ...(isObject(section.style) ? section.style : {}), height: 'fill' };
    section.children = [codeNode(component)];
    return true;
}

/** A named screen, or a fresh page that does not change any existing screen. */
function screenFor(screens: Obj[], a: CodeScreenArgs, keys: Obj, component: unknown): { screen: Obj } | Problem {
    if (a.screenId !== undefined) {
        const screen = screens.find((s) => isObject(s) && s.id === a.screenId);
        if (!screen) return { error: 'No code screen ' + JSON.stringify(a.screenId) + '.', _fixHint: 'Leave screenId out to make a new code screen.' };
        if (codeScreenNode(screen) || fillEmptyPage(screen, component)) return { screen };
        return { error: 'No code screen at this id. Only an empty page with a single section can become a code screen.',
            _fixHint: 'Preserve this page. Add a code_component to its section, or leave screenId out to add a new screen.' };
    }
    if (component === undefined) return { error: 'A new code screen needs the component it shows (component).' };
    if (keys.name === undefined) return { error: 'A new code screen needs a name.' };
    const screen: Obj = { id: newId('screen'), name: keys.name, kind: CODE_SCREEN_KIND, maxWidth: 'full', sections: [{ id: newId('section'), style: { height: 'fill' }, children: [codeNode(component)] }] };
    screens.push(screen);
    return { screen };
}

/** The node's props with the parts the call names (null removes one). */
function wired(node: Obj, a: CodeScreenArgs, component: unknown): Obj {
    const props: Obj = { ...(isObject(node.props) ? node.props : {}) };
    if (component !== undefined) props.component = component;
    for (const part of NODE_PARTS) {
        if (a[part] === null) delete props[part];
        else if (a[part] !== undefined) props[part] = a[part];
    }
    return props;
}

/**
 * The definition with a code screen added (no screenId) or changed (screenId of a code screen).
 * Pure: `def` is not touched. Answers the new definition and the ids, or a problem sentence.
 */
export function upsertCodeScreen(def: Obj, a: CodeScreenArgs): { def: Obj; screenId: string; nodeId: string; created: boolean } | Problem {
    const read = screenKeys(a);
    if ('error' in read) return read;
    if (typeof a.screenId === 'string' && publicScreenIds(def).has(a.screenId)) {
        return { error: 'A code screen is only available to signed-in users. Choose an internal screen.' };
    }
    const next = structuredClone(def);
    const decls = isObject(next.codeComponents) ? next.codeComponents : {};
    const component = a.component;
    if (component !== undefined && !(isComponentName(component) && Object.hasOwn(decls, component))) {
        return { error: `No code component ${JSON.stringify(component)} is declared.`, _fixHint: 'Declare it with app_code_component and write its code first.' };
    }
    const screens = listOf(next.screens) as Obj[];
    next.screens = screens;
    const found = screenFor(screens, a, read.keys, component);
    if ('error' in found) return found;
    const { screen } = found;
    Object.assign(screen, read.keys);
    const node = codeScreenNode(screen) as Obj;
    node.props = wired(node, a, component);
    return { def: next, screenId: String(screen.id), nodeId: String(node.id), created: a.screenId === undefined };
}
