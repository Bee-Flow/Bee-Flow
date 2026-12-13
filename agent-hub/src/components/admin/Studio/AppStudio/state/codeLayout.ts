import { fillCodeScreen, publicScreenIds, singleCodeNode } from '@shared/appDefinition/codeOps.mjs';
import type { AppDefinition, AppNode, AppScreen, AppSection } from '../inspector/appDefinition';
import { isObject } from './actionSteps';

/** An explicit switch to a page should keep the same node, events and role rules. */
function undoFill<T extends AppNode | AppSection>(item: T): T {
    if (!isObject(item.style) || item.style.height !== 'fill') return item;
    const style = { ...item.style };
    delete style.height;
    return { ...item, style };
}

function asPage(screen: AppScreen): AppScreen {
    const page = { ...screen };
    delete page.kind;
    page.sections = screen.sections?.map(section => ({
        ...undoFill(section),
        children: section.children?.map(child => child.type === 'code_component' ? undoFill(child) : child),
    }));
    return page;
}

/** The one declared instance eligible for the full-screen tools. Never offer them on public pages. */
export function screenComponent(def: AppDefinition, screen: AppScreen) {
    if (screen.kind && screen.kind !== 'code' && screen.kind !== 'page') return null;
    if (isObject(def.code) && typeof def.code.off === 'string') return null;
    const instance = singleCodeNode(screen) as AppNode | null;
    const name = instance?.props?.component;
    if (!instance || typeof name !== 'string' || !isObject(def.codeComponents)) return null;
    if (!Object.hasOwn(def.codeComponents, name) || publicScreenIds(def).has(screen.id)) return null;
    return { name, id: instance.id };
}

export function changeCodeLayout(def: AppDefinition, screenId: string): AppDefinition {
    const screen = def.screens?.find(s => s.id === screenId);
    if (!screen) return def;
    const component = screenComponent(def, screen);
    if (!component) return def;
    const next = screen.kind === 'code' ? asPage(screen) : fillCodeScreen(screen, component.name) as AppScreen | null;
    return next ? { ...def, screens: def.screens?.map(s => s === screen ? next : s) } : def;
}

/** A keyboard paste, duplicate or removal can also change the shape of an existing code screen.
 * Keep that visual edit and its layout change together in a single undo entry. */
export function pageAfterLayoutEdit(before: AppDefinition | null, next: AppDefinition): AppDefinition {
    const invalid = next.screens?.filter(screen => screen.kind === 'code' && !singleCodeNode(screen));
    if (!invalid?.length) return next;
    const changed = invalid.filter(screen => before?.screens?.some(old =>
        old.id === screen.id && old.kind === 'code' && singleCodeNode(old)));
    if (!changed.length) return next;
    return { ...next, screens: next.screens?.map(s => changed.includes(s) ? asPage(s) : s) };
}
