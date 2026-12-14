import { AlertTriangle, Ellipsis, Plus, Server } from 'lucide-react';
import type { MouseEvent } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { EntryNode, GraphNode, StepNode } from '../stepGraph';
import { stepMeta } from '../stepKinds';
import { summarise } from './ActionFlowEditor.helpers';
import './actionOutline.css';

interface Actions {
    selected: string | null;
    select: (id: string) => void;
    add?: (where: { prefix: string; after?: string }) => void;
    menu?: (item: { id: string; x: number; y: number }) => void;
}

interface Props extends Actions {
    nodes: GraphNode[];
    options: Parameters<typeof summarise>[1];
}

interface Item {
    node: StepNode;
    branches: Branch[];
}
interface Branch {
    entry?: EntryNode;
    items: Item[];
}

/** Attach each scope to its owner in the same pre-order as the app runner. */
function outline(nodes: GraphNode[]) {
    const root: Branch = { items: [] };
    const owners = new Map<string, Item>();
    const lists = new Map([['', root]]);
    for (const node of nodes) {
        if (node.isEntry) {
            const branch: Branch = { entry: node, items: [] };
            lists.set(node.prefix, branch);
            owners.get(node.parentId ?? '')?.branches.push(branch);
        } else {
            const item: Item = { node, branches: [] };
            lists.get(node.prefix)?.items.push(item);
            owners.set(node.id, item);
        }
    }
    return root;
}

function Row({ node, actions }: { node: StepNode; actions: Props }) {
    const { t } = useTranslation();
    const meta = stepMeta(node.kind, t);
    const Icon = meta.icon;
    const label = node.kind === 'code' ? t('studio_logic.script', 'Calculation') : meta.label;
    const summary = summarise(node.step, actions.options, t);
    const open = (event: MouseEvent<HTMLButtonElement>) => {
        if (!actions.menu) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        actions.menu({ id: node.id, x: event.clientX || rect.left, y: event.clientY || rect.bottom });
    };
    return (
        <div className="studio-action-step" data-current={node.id === actions.selected}>
            <button type="button" className="studio-action-select" aria-pressed={node.id === actions.selected}
                onClick={() => actions.select(node.id)} onContextMenu={open}>
                <span className="studio-action-symbol" data-group={meta.group}><Icon size={17} aria-hidden /></span>
                <span className="min-w-0">
                    <strong>{label}</strong>
                    <span data-step-missing-ref={summary.missing || undefined}>
                        {summary.missing && <AlertTriangle size={14} aria-label={t('studio_apps_edit.action_flow.missing', 'This no longer exists')} />}
                        {summary.text || meta.blurb}
                    </span>
                </span>
                {meta.server && <Server className="ms-auto shrink-0" size={14} aria-label={t('studio_apps_edit.action_flow.runs_on_server', 'Runs on the server')} />}
            </button>
            {actions.add && <button type="button" className="studio-action-tool" onClick={() => actions.add?.({ prefix: node.prefix, after: node.id })}
                aria-label={t('studio_logic.after', 'Insert after {step}', { step: label })}><Plus size={16} aria-hidden /></button>}
            {actions.menu && <button type="button" className="studio-action-tool" onClick={open} aria-haspopup="menu"
                aria-label={t('studio_logic.more', 'More options for {step}', { step: label })}><Ellipsis size={16} aria-hidden /></button>}
        </div>
    );
}

function ScopeList({ branch, actions }: { branch: Branch; actions: Props }) {
    const { t } = useTranslation();
    const { entry, items } = branch;
    const label = entry?.scopeLabel;
    return <div className="studio-action-branch">
        {entry && <div className="studio-action-condition">
            <strong>{label}</strong>
            {actions.add && <button type="button" aria-label={t('studio_apps_edit.action_flow.add_step_to', 'Add a step to {scope}', { scope: label })}
                onClick={() => actions.add?.({ prefix: entry.prefix })}><Plus size={14} aria-hidden /></button>}
        </div>}
        {items.length > 0 ? <ol aria-label={label || t('studio_logic.action_list', 'Actions in order')}>
            {items.map(({ node, branches }) => <li key={node.id}>
                <Row node={node} actions={actions} />
                {branches.map((child) => <ScopeList key={child.entry?.id} branch={child} actions={actions} />)}
            </li>)}
        </ol> : <p>{t('studio_logic.empty_branch', 'Continue without doing anything here')}</p>}
    </div>;
}

export default function ActionOutline(props: Props) {
    const { t } = useTranslation();
    return <div className="studio-action-outline">
        {props.nodes.length ? <ScopeList branch={outline(props.nodes)} actions={props} /> :
            <div className="studio-action-empty">
                <p>{t('studio_apps_edit.action_flow.nothing_yet', 'Nothing happens yet.')}</p>
                {props.add && <button type="button" onClick={() => props.add?.({ prefix: '' })}>
                    <Plus size={16} aria-hidden />{t('studio_apps_edit.action_flow.add_first', 'Add the first step')}
                </button>}
            </div>}
    </div>;
}
