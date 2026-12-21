import { ArrowUpRight, ChevronDown, History, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useId, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { DesignArea } from '@shared/appDefinition/designChanges.mts';
import type { menuChange } from '@shared/appDefinition/menuAppearance.mts';
import type { AppDefinition, AppNode } from '../inspector/appDefinition';
import { nodeLabel } from '../inspector/nodeLabel';
import { visualNodeName } from '../editor/visualIdentity';
import { findNode, findScreen, findSection } from '../state/definitionOps';
import { plainLine } from './conversationCopy';

export interface DraftDiff {
    addedIds: Set<string>;
    changedIds: Set<string>;
    areas?: DesignArea[];
    menu?: ReturnType<typeof menuChange>;
    [key: string]: unknown;
}

export interface TurnChange {
    diff: DraftDiff;
    finalDef: AppDefinition;
    /** Only the live editor that committed this draft can undo its history entry. */
    committed?: { appId: string; version: number | string };
}

export interface ChangeActions {
    change: TurnChange;
    onSelect: (nodeId: string) => void;
    onUndo: (() => void) | null;
    onRevert: (() => void) | null;
}

type Row = { title: string; target?: string; kind: 'added' | 'changed' };

/** Use the name from the canvas and inspector. An implementation name is never a fallback. */
export function displayNodeName(node: AppNode, definition: AppDefinition, t: TranslateFn) {
    const custom = node.type === 'code_component' || node.type === 'react_block';
    const name = custom ? visualNodeName(definition, node, t) ?? node.props?.label : nodeLabel(node, t, definition);
    return plainLine(name) || t('app_studio.shell.component', 'Component');
}

function entity(definition: AppDefinition, id: string, t: TranslateFn) {
    const found = findNode(definition, id);
    if (found) return { title: displayNodeName(found.node, definition, t), target: id };
    const screen = findScreen(definition, id);
    if (screen) return { title: plainLine(screen.name) || t('app_studio.builder.act.kind_screen', 'Screen'), target: id };
    const section = findSection(definition, id);
    if (section) return { title: t('studio_conversation.layout', 'Screen layout'), target: section.screen.id };
    const action = definition.actions?.[id];
    return { title: plainLine(action?.label) || plainLine(action?.name) || t('app_studio.builder.act.kind_action', 'Action') };
}

function menuTitle(menu: DraftDiff['menu'], t: TranslateFn) {
    if (menu === 'order') return t('studio_conversation.order', 'Screen order');
    if (menu === 'both') return t('studio_conversation.menu_order', 'Menu and screen order');
    return t('studio_conversation.menu', 'App menu');
}

function areaTitle(area: DesignArea, t: TranslateFn) {
    switch (area) {
        case 'parts': return t('studio_visual.change_parts', 'Shared parts');
        case 'appearance': return t('studio_visual.change_appearance', 'App appearance');
        case 'details': return t('studio_visual.change_details', 'App details');
        case 'values': return t('studio_visual.change_values', 'Shared values');
        case 'access': return t('studio_visual.change_access', 'App roles');
        case 'screens': return t('studio_visual.change_screens', 'Screens');
        case 'layout': return t('studio_visual.change_layout', 'Screen layout');
        case 'actions': return t('studio_visual.change_actions', 'Actions');
    }
}

function rowsOf({ diff, finalDef }: TurnChange, t: TranslateFn): Row[] {
    const rows: Row[] = [];
    if (diff.menu) rows.push({ title: menuTitle(diff.menu, t), kind: 'changed' });
    for (const area of diff.areas ?? []) rows.push({ title: areaTitle(area, t), kind: 'changed' });
    const covered = new Set<string>();
    for (const id of new Set([...diff.addedIds, ...diff.changedIds])) {
        const { target, title } = entity(finalDef, id, t);
        // Several added sections on a new screen all lead to that screen. List it only once.
        if (target && (covered.has(target) || (target !== id && (diff.addedIds.has(target) || diff.changedIds.has(target))))) continue;
        if (target) covered.add(target);
        rows.push({ target, title, kind: diff.addedIds.has(id) ? 'added' : 'changed' });
    }
    return rows;
}

const ACTION_BUTTON = 'inline-flex min-h-8 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]';

function ChangeRow({ row, onSelect }: { row: Row; onSelect: ChangeActions['onSelect'] }) {
    const { t } = useTranslation();
    const { title, target, kind } = row;
    const label = kind === 'added' ? t('studio_conversation.added', 'Added') : t('studio_conversation.updated', 'Updated');
    const words = <><span className="shrink-0 text-[var(--text-secondary)]">{label}</span> <span className="min-w-0">{title}</span></>;
    const layout = 'flex min-h-8 w-full items-center gap-1.5 rounded-md px-1.5 text-left text-xs leading-5 text-[var(--text-primary)]';
    return <li>{target ? (
        <button type="button" className={layout + ' hover:bg-[var(--bg-tertiary)]'} onClick={() => onSelect(target)}>
            {words}
            <ArrowUpRight size={13} aria-hidden className="ml-auto shrink-0 text-[var(--text-secondary)]" />
        </button>
    ) : <div className={layout}>{words}</div>}</li>;
}

/** Only resolve the full list if the reader opens it. The draft can be large. */
function ChangeList({ actions }: { actions: ChangeActions }) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const rows = rowsOf(actions.change, t);
    const limit = 6;
    const visible = expanded ? rows : rows.slice(0, limit);
    return (
        <>
            <ul>
                {visible.map((row, i) => <ChangeRow key={row.target ?? i} row={row} onSelect={actions.onSelect} />)}
            </ul>
            {rows.length > visible.length && (
                <button type="button" className={ACTION_BUTTON} onClick={() => setExpanded(true)}>
                    {t('studio_conversation.more_changes', 'Show {n} more', { n: rows.length - limit })}
                </button>
            )}
        </>
    );
}

/** One inline disclosure holds changes, optional data results and recovery actions. */
export default function WhatChanged({ actions, children, title }: { actions?: ChangeActions; children?: ReactNode; title: string }) {
    const [open, setOpen] = useState(false);
    const id = useId();
    const { t } = useTranslation();
    return (
        <div data-what-changed="" className="contents">
            <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}
                className="group/change inline-flex min-h-8 items-center gap-1 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                {title}
                <ChevronDown size={14} aria-hidden className="shrink-0 group-aria-expanded/change:rotate-180" />
            </button>
            {open && (
                <div id={id} className="w-full min-w-0 border-l-2 border-[var(--border-default)] pl-2">
                    {actions && <ChangeList actions={actions} />}
                    {children}
                    {(actions?.onUndo || actions?.onRevert) && (
                        <div className="mt-1 flex flex-wrap items-center gap-x-1 border-t border-[var(--border-default)] pt-1">
                            {actions.onUndo && (
                                <button type="button" onClick={actions.onUndo} className={ACTION_BUTTON}>
                                    <Undo2 size={14} aria-hidden />{t('studio_conversation.undo', 'Undo change')}
                                </button>
                            )}
                            {actions.onRevert && (
                                <button type="button" onClick={actions.onRevert} className={ACTION_BUTTON}>
                                    <History size={14} aria-hidden />{t('studio_conversation.history', 'Version history')}
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
