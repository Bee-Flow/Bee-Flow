/** The builder uses the same visual edits as the inspector, without posting rendered record data. */
import { randomUUID } from 'node:crypto';
import { readVisualBundle, visualParts } from '../../shared/appDefinition/visualBundle.mts';
import { appliedDesign, visualId, type VisualPatch } from '../../shared/appDefinition/visualDesign.mts';
import { editPart, orderedParts, type PartChange } from '../../shared/appDefinition/visualOps.mts';
import { adoptCanonical, ops } from '../builderTools/blockToolShared.mts';
import { componentDecl, isObject } from './codeComponents.mts';
import { defaultCodeStore } from './codeTree.mts';
import { designRefusal } from './visualProject.mts';
import type { CodeToolWrap } from './codeTools.mts';

type Obj = Record<string, unknown>;

/** Resolve the declaration from the saved draft, never from a client-supplied component name. */
export function selectedEditTarget(def: Obj, nodeId: unknown, part: unknown) {
    if (typeof nodeId !== 'string' || !visualId(part)) return null;
    const node = ops.findNode(def, nodeId)?.node;
    if (node?.type !== 'code_component' || !isObject(node.props)) return null;
    const name = node.props.component;
    if (typeof name !== 'string' || !componentDecl(def, name)?.visual) return null;
    return { name, editPart: { nodeId, id: part, scope: 'instance', op: 'patch' } };
}

async function placement(wrap: CodeToolWrap, nodeId: unknown) {
    if (typeof nodeId !== 'string' || !wrap.appId || !isObject(wrap.def.code)) return null;
    const found = ops.findNode(wrap.def, nodeId);
    const node = found?.node;
    if (node?.type !== 'code_component' || !isObject(node.props)) return null;
    const { component: name, design } = node.props;
    const decl = componentDecl(wrap.def, name);
    const bundle = wrap.def.code.bundle;
    if (!decl?.visual || typeof name !== 'string' || typeof bundle !== 'string') return null;
    const file = await defaultCodeStore().getBlob(wrap.appId, bundle);
    if (!file) return null;
    const parts = visualParts(readVisualBundle(file.toString('utf8')).catalog, name, found?.screen?.kind === 'code');
    return { parts, name, decl, design, bundle, nodeId, appId: wrap.appId };
}

export async function inspectPlacement(wrap: CodeToolWrap, args: Obj): Promise<Obj> {
    const data = await placement(wrap, args.nodeId);
    if (!data) return { error: 'Select a placed, editable component first.' };
    const merged = appliedDesign(data.decl.design, data.design);
    const ordered = orderedParts(data.parts, merged);
    const parts = args.partId ? ordered.filter(p => p.id === args.partId) : ordered;
    const offset = Number.isSafeInteger(args.offset) ? Math.max(0, Number(args.offset)) : 0;
    return {
        component: data.name, nodeId: data.nodeId, total: parts.length,
        parts: parts.slice(offset, offset + 60).map(p => ({
            ...p, shared: isObject(data.decl.design) ? data.decl.design[p.id] : undefined,
            local: isObject(data.design) ? data.design[p.id] : undefined,
        })),
    };
}

function operation(input: Obj): PartChange | null {
    if (!visualId(input.id)) return null;
    const id = input.id;
    switch (input.op) {
        case 'up': return { op: 'step', id, by: -1 };
        case 'down': return { op: 'step', id, by: 1 };
        case 'reset': return { op: 'reset', id };
        case 'remove': return { op: 'patch', id, patch: { removed: true } };
        case 'add': {
            if (typeof input.tag !== 'string' || typeof input.text !== 'string') return null;
            return { op: 'add', parent: id, tag: input.tag as NonNullable<VisualPatch['tag']>, id: 'added_' + randomUUID(), text: input.text };
        }
        case 'patch': return isObject(input.patch) ? { op: 'patch', id, patch: input.patch } : null;
        default: return null;
    }
}

export async function changePlacement(wrap: CodeToolWrap, name: string, input: unknown): Promise<Obj> {
    if (!isObject(input)) return { error: 'Specify the placement and the part to change.' };
    const data = await placement(wrap, input.nodeId);
    const change = operation(input);
    if (!data || data.name !== name || !change) return { error: 'Read this placement with app_code_list {nodeId} and use a current part id.' };
    const scope = input.scope === 'shared' ? 'shared' : 'instance';
    const design = editPart(data.parts, data.decl.design, data.design, scope, change);
    if (!design || !isObject(wrap.def.codeComponents)) return { error: 'This part cannot be changed here. Check the selection and the scope.' };
    const def = scope === 'instance' ? ops.updateNodeProps(wrap.def, data.nodeId, { design }) : {
        ...wrap.def, codeComponents: { ...wrap.def.codeComponents, [name]: { ...data.decl, design } },
    };
    if (!isObject(def)) return { error: 'The component is no longer placed.' };
    const issue = await designRefusal(def, data.appId, defaultCodeStore(), data.bundle, wrap.dataModel);
    if (issue) return { error: issue };
    return adoptCanonical(wrap, def, { component: name, partId: change.id, nodeId: data.nodeId, scope });
}
