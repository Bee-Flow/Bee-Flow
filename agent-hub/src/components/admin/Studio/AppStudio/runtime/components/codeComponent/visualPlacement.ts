import { useMemo } from 'react';
import { appliedDesign, visualId, type VisualPart } from '@shared/appDefinition/visualDesign.mts';
import { inputContract } from '@shared/appDefinition/visualInputs.mts';
import { readVisualBundle, scopeIndex, visualParts } from '@shared/appDefinition/visualBundle.mts';
import { useOptionalAppEditor } from '@/components/admin/Studio/AppStudio/state/AppEditorContext';
import { isObject } from '@/components/admin/Studio/AppStudio/state/actionSteps';

export function useVisualBundle(source: string | undefined, name: string, fullScreen = true) {
    return useMemo(() => {
        const { js, css, catalog } = readVisualBundle(source || '');
        const parts = visualParts(catalog, name, fullScreen);
        return { js, css, parts };
    }, [source, name, fullScreen]);
}

interface Placement {
    name: string;
    id: string;
    bundleRef: string;
    declarations: unknown;
    design?: unknown;
    editing: boolean;
    parts: VisualPart[];
    css: string;
}

function instanceDeclaration(declarations: unknown, name: string) {
    const decl = isObject(declarations) && Object.hasOwn(declarations, name) ? declarations[name] : null;
    return isObject(decl) ? decl : {};
}

/**
 * The frame can ask to select one of this bundle's parts. It cannot supply any
 * values, patch the app or select another placement. The outer ReactFrame also
 * verifies the source window; an old frame must not select from a new build.
 */
export function useVisualPlacement(placement: Placement) {
    const { name, id, bundleRef, declarations, design, editing, parts, css } = placement;
    const editor = useOptionalAppEditor();
    const decl = instanceDeclaration(declarations, name);
    const changes = useMemo(() => appliedDesign(decl.design, design), [decl.design, design]);
    const contracts = useMemo(() => Object.fromEntries(Object.entries(changes).flatMap(([part, patch]) => {
        const input = inputContract(decl, patch);
        return input ? [[part, input]] : [];
    })), [decl, changes]);
    const visual = decl.visual === true && parts.length > 0;
    const active = editor?.activePart;
    const sites = useMemo(() => scopeIndex(parts), [parts]);
    const selected = editor?.selectedNodeId === id && active?.nodeId === id ? active.id : null;
    const studio = visual || css ? { __bfStudio: { instance: id, version: bundleRef, changes, contracts, sites, selected, editing: visual && editing, css } } : {};
    const select = (data: Record<string, unknown>) => {
        if (!visual || !editing || !editor || editor.streamLock || data.event !== 'studio.select') return;
        const value = data.value;
        if (!isObject(value) || value.instance !== id || value.version !== bundleRef) return;
        const part = value.part;
        if (part !== null && (!visualId(part) || (!parts.some(p => p.id === part) && !changes[part]?.tag))) return;
        editor.dispatch({ type: 'select_part', nodeId: id, id: part });
    };
    return { visual, studio, select };
}
