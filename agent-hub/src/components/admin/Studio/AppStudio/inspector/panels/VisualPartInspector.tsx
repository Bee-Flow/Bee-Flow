import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/shared/Button';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { visitTree } from '@shared/appDefinition/tree.mjs';
import { appliedDesign, type VisualPart, type VisualPatch } from '@shared/appDefinition/visualDesign.mts';
import { editPart, orderedParts, type PartChange, type Scope } from '@shared/appDefinition/visualOps.mts';
import { useMayDo } from '../../collab/buildRights';
import { fetchCodeArtifact } from '../../code/appCodeApi';
import { useVisualBundle } from '../../runtime/components/codeComponent/visualPlacement';
import { useOptionalAppEditor } from '../../state/AppEditorContext';
import { isObject } from '../../state/actionSteps';
import type { AppDefinition, AppNode } from '../appDefinition';
import { SelectField } from './kit';
import { AppearanceFields, ContentFields } from './VisualFields';

type Obj = Record<string, unknown>;
type Props = {
    nodeId: string; local: unknown; name: string; appId: string; bundle: string; definition: AppDefinition; declaration: Obj;
    onCommit: (d: AppDefinition) => void; patch: (p: Obj) => void; disabled: boolean;
};
type Item = ReturnType<typeof orderedParts>[number];
type Apply = (change: PartChange) => void;

function additions(t: TranslateFn) {
    return {
        h2: t('studio_visual.heading', 'Heading'),
        p: t('studio_visual.paragraph', 'Paragraph'),
        span: t('studio_visual.label', 'Label'),
        button: t('studio_visual.button', 'Button'),
        input: t('studio_visual.input', 'Input field'),
        div: t('studio_visual.group', 'Group'),
    };
}

function placementSummary(definition: AppDefinition, name: string, nodeId: string) {
    const screens: string[] = [];
    let count = 0;
    let fullScreen = false;
    for (const screen of definition.screens || []) {
        const before = count;
        for (const section of screen.sections || []) {
            visitTree(section.children, (node: AppNode) => {
                if (node.type !== 'code_component' || node.props?.component !== name) return;
                if (node.id === nodeId) fullScreen = screen.kind === 'code';
                count++;
            });
        }
        if (count > before && screen.name) screens.push(screen.name);
    }
    return { fullScreen, count, screens: screens.join(', ') };
}

function partName(part: VisualPart, patch: VisualPatch, t: TranslateFn) {
    const labels = additions(t);
    const tags: Record<string, string> = {
        ...labels, h1: labels.h2, h3: labels.h2, h4: labels.h2, h5: labels.h2, h6: labels.h2,
        section: t('studio_visual.section', 'Section'), main: t('studio_visual.main', 'Main content'),
        header: t('studio_visual.header', 'Header'), footer: t('studio_visual.footer', 'Footer'),
        nav: t('studio_visual.nav', 'Navigation'), ul: t('studio_visual.list', 'List'), ol: t('studio_visual.list', 'List'),
        li: t('studio_visual.list_item', 'List item'), img: t('studio_visual.image', 'Image'),
        table: t('studio_visual.table', 'Table'), VirtualTable: t('studio_visual.table', 'Table'),
        a: t('studio_visual.link', 'Link'), strong: labels.span, label: labels.span, Button: labels.button,
        TextField: labels.input, SelectField: t('studio_visual.choice', 'Drop-down list'),
        CheckboxField: t('studio_visual.check', 'Checkbox'),
    };
    const named = patch.text || part.text || part.label || tags[part.tag] || t('studio_visual.part', 'Part');
    if (patch.removed) return t('studio_visual.removed', '{name} (removed)', { name: named });
    if (patch.hidden) return t('studio_visual.hidden', '{name} (hidden)', { name: named });
    return part.repeated ? t('studio_visual.repeated', '{name} (repeated)', { name: named }) : named;
}

function AddInside({ part, apply }: { part: Item; apply: Apply }) {
    const { t } = useTranslation();
    if (!part.children) return null;
    const types = additions(t);
    const add = (value: string) => {
        if (!Object.hasOwn(types, value)) return;
        const tag = value as keyof typeof types;
        const id = 'added_' + crypto.randomUUID();
        apply({ op: 'add', parent: part.id, tag, id, text: tag === 'div' ? '' : types[tag] });
    };
    return (
        <SelectField ariaLabel={t('studio_visual.add', 'Add inside this part')} value="" onChange={add}
            options={[{ value: '', label: t('studio_visual.add', 'Add inside this part') }, ...Object.entries(types).map(([value, label]) => ({ value, label }))]} />
    );
}

function PartActions({ part, value, apply }: { part: Item; value: VisualPatch; apply: Apply }) {
    const { t } = useTranslation();
    const id = part.id;
    if (value.removed) {
        return <Button size="sm" onClick={() => apply({ op: 'patch', id, patch: { removed: false } })}>
            {t('studio_visual.restore', 'Restore part')}
        </Button>;
    }
    return (
        <>
            <AddInside part={part} apply={apply} />
            <div className="flex flex-wrap gap-1">
                {part.parent && <>
                    <Button size="sm" variant="secondary" icon={ArrowUp} disabled={!part.index}
                        aria-label={t('studio_visual.up', 'Move up')} onClick={() => apply({ op: 'step', id, by: -1 })} />
                    <Button size="sm" variant="secondary" icon={ArrowDown} disabled={part.index === part.count - 1}
                        aria-label={t('studio_visual.down', 'Move down')} onClick={() => apply({ op: 'step', id, by: 1 })} />
                </>}
                <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => apply({ op: 'reset', id })}>
                    {t('studio_visual.reset', 'Reset')}
                </Button>
                {part.parent && <Button size="sm" variant="ghost" icon={Trash2}
                    onClick={() => apply({ op: 'patch', id, patch: { removed: true } })}>
                    {t('studio_visual.remove', 'Remove')}
                </Button>}
            </div>
        </>
    );
}

function usePartEditor(props: Props, source: VisualPart[], scope: Scope) {
    const { nodeId, definition, declaration, name } = props;
    const editor = useOptionalAppEditor();
    const current = editor?.activePart;
    const select = (id: string) => editor?.dispatch({ type: 'select_part', nodeId, id });
    const local = scope === 'shared' ? null : props.local;
    const design = useMemo(() => appliedDesign(declaration.design, local), [declaration.design, local]);
    const items = useMemo(() => orderedParts(source, design), [source, design]);
    const part = (current?.nodeId === nodeId && items.find(p => p.id === current.id)) || items[0];
    const apply: Apply = change => {
        const next = editPart(source, declaration.design, local, scope, change);
        if (!next) return;
        if (scope === 'shared') {
            const all = isObject(definition.codeComponents) ? definition.codeComponents : {};
            props.onCommit({ ...definition, codeComponents: { ...all, [name]: { ...declaration, design: next } } });
        } else props.patch({ design: next });
        if (change.op === 'add') select(change.id);
    };
    return { select, items, part, design, apply };
}

/** A click in the live canvas and a choice in the outline select exactly the same part. */
export default function VisualPartInspector(props: Props) {
    const { t } = useTranslation();
    const { bundle, appId, declaration, name, disabled } = props;
    const canEdit = useMayDo('code_write');
    const [scope, setScope] = useState<Scope>('instance');
    const artifact = useQuery({ queryKey: ['app-code-artifact', appId, bundle], queryFn: () => fetchCodeArtifact(appId, bundle), staleTime: Infinity });
    const summary = useMemo(() => placementSummary(props.definition, name, props.nodeId), [props.definition, name, props.nodeId]);
    const { parts } = useVisualBundle(artifact.data, name, summary.fullScreen);
    const { select, items, part, design, apply } = usePartEditor(props, parts, scope);
    if (!part) return <p role="status">{artifact.isLoading ? t('studio_visual.loading', 'Loading parts…')
        : t('studio_visual.unavailable', 'Could not load the editable parts. Try opening the last saved version.')}</p>;
    const value = design[part.id] || {};
    const fields = { part, value, update: (patch: Extract<PartChange, { op: 'patch' }>['patch']) => apply({ op: 'patch', id: part.id, patch }) };
    return (
        <fieldset className="flex min-w-0 flex-col gap-3 border-b border-[var(--border-default)] pb-4" disabled={disabled || !canEdit}
            data-studio-parts={name}>
            <SelectField label={t('studio_visual.selected', 'Selected part')} value={part.id} onChange={select}
                options={items.map((p, index) => ({ value: p.id, label: ' '.repeat(Math.min(p.depth, 12)) + (index + 1) + '. ' + partName(p, design[p.id] || {}, t) }))} />
            <SelectField label={t('studio_visual.apply', 'Apply changes to')} value={scope} onChange={v => setScope(v === 'shared' ? 'shared' : 'instance')}
                options={[{ value: 'instance', label: t('studio_visual.one', 'This placement') }, { value: 'shared', label: t('studio_visual.all', 'All placements') }]}
                hint={scope === 'shared' ? t('studio_visual.local_first', 'Individual changes keep their own values.') : undefined} />
            {scope === 'shared' && summary.count > 1 && <p className="text-xs text-[var(--text-secondary)]" role="status">
                {t('studio_visual.placements', 'Used in {count} places on {screens}.', { count: summary.count, screens: summary.screens })}
            </p>}
            {!value.removed && <>
                <ContentFields {...fields} appId={appId} decl={declaration} />
                <AppearanceFields {...fields} />
            </>}
            <PartActions part={part} value={value} apply={apply} />
        </fieldset>
    );
}
