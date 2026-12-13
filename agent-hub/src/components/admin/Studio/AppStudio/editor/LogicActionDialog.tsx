import { useState } from 'react';
import { ArrowRight, Link2 } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import type { AppAction, AppDefinition } from '../inspector/appDefinition';
import { getFormFields } from '../inspector/actionRefs';
import { findNode, NODE_EVENTS, setAction, setNodeEvent } from '../state/definitionOps';
import { useMayDo } from '../collab/buildRights';
import { acceptsAction, codeEvents, linkCodeEvent } from '../state/codeWiring';
import { ownAction } from '../state/actionSteps';
import AskAiButton from '../inspector/AskAiButton';
import useAskAi from '../inspector/useAskAi';
import ActionQuickEditor from '../inspector/ActionQuickEditor';
import ActionFlowEditor from '../flow/ActionFlowEditor';
import { ImpactPills } from './LogicToolbar';
import type { ActionRow } from './logicImpact';

interface Props {
    rows: ActionRow[];
    selected: ActionRow;
    definition: AppDefinition;
    commit?: (next: AppDefinition) => void;
    onClose: () => void;
    onSelect: (row: ActionRow) => void;
}

function codeSlot(row: ActionRow) {
    return row.nodeType === 'code_component' && row.surface === `events.${row.event}`;
}

function canAttach(row: ActionRow, canWire: boolean) {
    if (row.wired || !row.nodeId || !row.event) return false;
    return codeSlot(row) ? canWire : !row.surface && NODE_EVENTS.includes(row.event);
}

function codeDeclaration(definition: AppDefinition, row: ActionRow) {
    if (!row.nodeId || !codeSlot(row)) return undefined;
    const node = findNode(definition, row.nodeId)?.node;
    return codeEvents(definition, node).find(([name]) => name === row.event)?.[1];
}

function connectAction(definition: AppDefinition, origin: ActionRow, action: ActionRow) {
    const { nodeId, event } = origin;
    if (!nodeId || !event || !action.actionId) return definition;
    return codeSlot(origin)
        ? linkCodeEvent(definition, nodeId, event, action.actionId)
        : setNodeEvent(definition, nodeId, event, action.actionId);
}

function site(row: ActionRow) {
    return [row.screenName, row.surfaceLabel, row.when].filter(Boolean).join(' · ');
}

function linkOptions({ rows, selected, definition }: Props, canWire: boolean) {
    const from = canAttach(selected, canWire);
    if (!from && !selected.actionKind) return null;
    const available = rows.filter(row => canAttach(row, canWire));
    const actions = new Map<string, ActionRow>();
    for (const row of rows) {
        if (row.actionId && row.actionKind && !actions.has(row.actionId)) actions.set(row.actionId, row);
    }
    const options = from ? [...actions.values()] : available;
    const required = codeDeclaration(definition, selected);
    const availableFor = (row: ActionRow) => {
        const decl = from ? required : codeDeclaration(definition, row);
        return !decl || acceptsAction(definition.actions, decl, (from ? row : selected).actionId || '');
    };
    const enabled = new Set(options.filter(availableFor).map(row => row.key));
    const needsResult = required?.returns === true || enabled.size < options.length;
    return needsResult || options.length ? { options, enabled, from, needsResult } : null;
}

function LinkAction(props: Props) {
    const { selected, definition, commit, onSelect } = props;
    const { t } = useTranslation();
    const [target, setTarget] = useState('');
    const canWire = useMayDo('code_write');
    const choices = commit && linkOptions(props, canWire);
    if (!commit || !choices) return null;
    const { options, enabled, from, needsResult } = choices;
    const picked = options.find(row => row.key === target && enabled.has(row.key));
    const origin = from ? selected : picked;
    const action = from ? picked : selected;
    const connect = () => {
        if (!origin || !action || !canAttach(origin, canWire)) return;
        const next = connectAction(definition, origin, action);
        if (next === definition) return;
        commit(next);
        onSelect(origin);
    };
    return (
        <div className="studio-logic-link">
            <label>
                {from ? t('studio_logic.connect_existing', 'Use an existing action') : t('studio_logic.connect_to', 'Also run this action from')}
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">{t('studio_logic.select', 'Choose…')}</option>
                    {options.map(row => (
                        <option key={row.key} value={row.key} disabled={!enabled.has(row.key)}>{from ? [row.what, row.surfaceLabel || row.screenName].filter(Boolean).join(' · ') : site(row)}</option>
                    ))}
                </select>
            </label>
            <button type="button" disabled={!picked} onClick={connect}><Link2 size={14} aria-hidden />{t('studio_logic.connect', 'Link')}</button>
            {from && picked && <div className="w-full"><ImpactPills impacts={picked.impacts} /></div>}
            {needsResult && !picked && <p className="studio-logic-secondary w-full">
                {t('studio_logic.return_missing', 'This event needs an action with a declared result. Ask AI to set one up.')}
            </p>}
        </div>
    );
}

function DraftActions({ selected, onClose }: Pick<Props, 'selected' | 'onClose'>) {
    const { t } = useTranslation();
    const ask = useAskAi();
    const { actionId, nodeId, event } = selected;
    function draft(explain: boolean) {
        const args = { trigger: site(selected), effect: selected.what };
        const text = explain
            ? t('studio_logic.explain_prompt', 'Explain “{trigger}” in plain language. Include conditions, data changes, shared actions and what happens on failure. Do not edit the app.', args)
            : t('studio_logic.edit_prompt', 'For “{trigger}” the current behavior is “{effect}”. Check the linked actions first. Keep other screens working. I want to change it so that ', args);
        onClose();
        ask(text, { actionId: actionId ?? undefined, nodeId: nodeId ?? undefined, event: event ?? undefined });
    }
    return (
        <div className="flex flex-wrap gap-2">
            {selected.actionKind && <AskAiButton onClick={() => draft(true)}>{t('studio_logic.explain_by_ai', 'Explain with AI')}</AskAiButton>}
            <AskAiButton onClick={() => draft(false)}>
                {actionId ? t('studio_logic.change_by_ai', 'Change with AI') : t('studio_logic.add_ai', 'Set up with AI')}
            </AskAiButton>
        </div>
    );
}

/** Show direct and indirect callers. An action referenced through another action affects those screens, too. */
function Related({ selected, rows, onSelect }: Props) {
    const { t } = useTranslation();
    const id = selected.actionId;
    if (!id) return null;
    const uses = rows.filter(row => row.wired && row.kind !== 'call' && (row.actionId === id || row.calls.includes(id)));
    const calls = selected.calls.map(key => rows.find(row => row.actionId === key)).filter((row): row is ActionRow => !!row);
    return (
        <div className="studio-logic-related">
            {uses.length > 1 && <details>
                <summary>{t('studio_logic.shared', 'Changes affect {count} places', { count: uses.length })}</summary>
                {uses.map(row => <span key={row.key}>{site(row)}</span>)}
            </details>}
            {calls.map(row => (
                <button key={row.key} type="button" onClick={() => onSelect(row)}>
                    {t('studio_logic.open_call', 'View linked action')} <ArrowRight size={14} aria-hidden /> {row.what}
                </button>
            ))}
        </div>
    );
}

function Settings({ action, selected, definition, commit }: Props & { action: AppAction }) {
    const actionId = selected.actionId;
    const node = selected.nodeId ? findNode(definition, selected.nodeId)?.node : null;
    const formFields = getFormFields(definition, node);
    const change = (next: AppAction) => {
        if (commit && actionId) commit(setAction(definition, actionId, next).def);
    };
    const props = { actionId, action, definition, onChange: change, node, formFields, disabled: !commit };
    return action.kind === 'sequence'
        ? <div className="studio-logic-sequence"><ActionFlowEditor {...props} /></div>
        : <ActionQuickEditor {...props} />;
}

export default function LogicActionDialog(props: Props) {
    const { t } = useTranslation();
    const { selected, definition, onClose, commit } = props;
    const action = ownAction(definition.actions, selected.actionId);
    return (
        <Modal open onClose={onClose} title={site(selected)} description={selected.what}
            size={action?.kind === 'sequence' ? 'full' : 'lg'}>
            <div className="studio-logic-dialog">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <ImpactPills impacts={selected.impacts} />
                    {commit && <DraftActions {...props} />}
                </div>
                {selected.tableNames.length > 0 && <p>{t('studio_logic.tables', 'Tables used')} · {selected.tableNames.join(' · ')}</p>}
                {action && <Related {...props} />}
                {action && <Settings {...props} action={action} />}
                <LinkAction {...props} />
                {action && commit && <p className="studio-logic-secondary">{t('studio_logic.autosave', 'Edits are saved to the app draft. Opening an action never runs it.')}</p>}
            </div>
        </Modal>
    );
}
