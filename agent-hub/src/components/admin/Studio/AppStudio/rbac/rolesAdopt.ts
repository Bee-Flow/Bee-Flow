import type { AppDefinition } from '../inspector/appDefinition';
import type { EditorChrome } from '../chat/builderPaneModel';

/**
 * A roles save that rewrote the app definition (a screen or node that named a removed role) answers
 * it: the editor adopts it as saved, and the roles are mirrored onto that one. Null when the save
 * did not rewrite it, or when the editor keeps unsaved edits of its own (their save then meets the
 * newer version).
 */
export function adoptRewritten(body: unknown, chrome: Pick<EditorChrome, 'adoptServerDefinition'> | null | undefined): AppDefinition | null {
    const b = (body ?? {}) as { definition?: AppDefinition; definitionVersion?: unknown };
    if (!b.definition || typeof b.definitionVersion !== 'number') return null;
    return chrome?.adoptServerDefinition?.(b.definition, b.definitionVersion) ? b.definition : null;
}
