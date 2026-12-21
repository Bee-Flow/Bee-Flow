import React from 'react';
import { Check, Plus, Play, Pin, PinOff, Loader2, Copy as CopyIcon, Trash2, Unlink } from 'lucide-react';
import type { ChromeBadge } from '../nodeTypeColors';
import { humanizeIssueText } from '../displayHelpers';
import useTranslation from '@/hooks/useTranslation';
import type { NodeRuntime, StepIssue, StepIssues } from './StepNodeBase.types';

const ACTION_BTN = 'h-6 w-6 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-30 disabled:cursor-not-allowed';

type ClickEvent = React.MouseEvent<HTMLButtonElement>;
const stopDown = (e: ClickEvent) => e.stopPropagation();

export interface StepActionToolbarProps {
    nodeId: string | null;
    rt: NodeRuntime;
    chromeVisibility: string;
    pinned: boolean | undefined;
    runInFlight: boolean;
    executingThis: boolean;
    showDuplicate: boolean;
    showDetach: boolean;
    showPin: boolean;
    showDelete: boolean;
}

/**
 * Action chrome — ONE centred row 8px above the card, five actions in a fixed
 * order so it never jumps from node to node (BFSF-346). R / D / U / P / Del do
 * the same on the selected card.
 */
export function StepActionToolbar({
    nodeId, rt, chromeVisibility, pinned, runInFlight, executingThis, showDuplicate, showDetach, showPin, showDelete,
}: StepActionToolbarProps) {
    const { t } = useTranslation();
    const onExecuteStep = rt.onExecuteStep;
    if (!((onExecuteStep || showDuplicate || showDetach || showPin || showDelete) && nodeId)) return null;
    return (
        <div
            className={`absolute left-1/2 -translate-x-1/2 flex items-center gap-0.5 px-1 py-0.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] shadow-sm z-[2] ${chromeVisibility} [top:-30px]`}
            data-testid="node-hover-toolbar"
        >
            {onExecuteStep && (
                <button
                    type="button"
                    onClick={(e: ClickEvent) => { e.stopPropagation(); onExecuteStep(nodeId, { mode: 'upTo' }); }}
                    onMouseDown={stopDown}
                    disabled={runInFlight || executingThis}
                    title={runInFlight ? 'Run in progress' : t('automation_edits.up_to_tip', 'Run up to here. Pinned steps reuse their saved output. Confirm before sending messages or writing data. Shortcut R')}
                    className={ACTION_BTN}
                    aria-label={t('automations.step_node_base.execute_step', 'Execute step')}
                >
                    {executingThis ? <Loader2 size={12} className="animate-spin" /> : <Play size={11} fill="currentColor" />}
                </button>
            )}
            {showDuplicate && (
                <button
                    type="button"
                    onClick={(e: ClickEvent) => { e.stopPropagation(); (rt.onDuplicateNode as (stepId: string) => void)(nodeId); }}
                    onMouseDown={stopDown}
                    title={t('automations.step_node_base.duplicate_this_step_d', 'Duplicate this step — D')}
                    aria-label={t('automations.step_node_base.duplicate_step', 'Duplicate step')}
                    className={ACTION_BTN}
                >
                    <CopyIcon size={11} />
                </button>
            )}
            {showDetach && (
                <button
                    type="button"
                    onClick={(e: ClickEvent) => { e.stopPropagation(); (rt.onDetachNode as (stepId: string) => void)(nodeId); }}
                    onMouseDown={stopDown}
                    title={t('automations.step_node_base.take_this_step_out_of_the', 'Take this step out of the flow (it stays on the canvas, its neighbours reconnect) — U')}
                    aria-label={t('automations.step_node_base.disconnect_step', 'Disconnect step')}
                    className={ACTION_BTN}
                >
                    <Unlink size={11} />
                </button>
            )}
            {showPin && (
                <button
                    type="button"
                    onClick={(e: ClickEvent) => { e.stopPropagation(); (rt.onPinNode as (stepId: string) => void)(nodeId); }}
                    onMouseDown={stopDown}
                    title={pinned
                        ? t('automations.step_node_base.unpin_title', 'Release the frozen output — P')
                        : t('automations.step_node_base.pin_title', 'Freeze the last output so later runs reuse it — P')}
                    aria-label={pinned ? t('automations.step_node_base.unpin_step', 'Unpin step') : t('automations.step_node_base.pin_step', 'Pin step')}
                    className={ACTION_BTN}
                    style={pinned ? { color: 'var(--pinned)' } : undefined}
                >
                    {pinned ? <PinOff size={11} /> : <Pin size={11} />}
                </button>
            )}
            {showDelete && (
                <button
                    type="button"
                    onClick={(e: ClickEvent) => { e.stopPropagation(); (rt.onDeleteNode as (stepId: string) => void)(nodeId); }}
                    onMouseDown={stopDown}
                    title={t('automations.step_node_base.delete_this_step_reconnects_its_neighbours', 'Delete this step (reconnects its neighbours) — Del')}
                    aria-label={t('automations.step_node_base.delete_step', 'Delete step')}
                    className={`${ACTION_BTN} hover:!text-[var(--error)]`}
                >
                    <Trash2 size={11} />
                </button>
            )}
        </div>
    );
}

/** A lone trigger needs a visible way to add its first action, even before hover. */
export function AddAfterButton({ nodeId, onAddAfter, chromeVisibility, firstStep }: {
    nodeId: string;
    onAddAfter: (nodeId: string) => void;
    chromeVisibility: string;
    firstStep: boolean;
}) {
    const { t } = useTranslation();
    const label = t('automations.step_node_base.add_next_step', 'Add next step');
    const placement = firstStep
        ? 'left-1/2 top-full -translate-x-1/2 mt-5 @[820px]/canvas:left-full @[820px]/canvas:top-1/2 @[820px]/canvas:translate-x-0 @[820px]/canvas:-translate-y-1/2 @[820px]/canvas:mt-0 @[820px]/canvas:ml-10 h-10 px-3.5 gap-2 rounded-xl border-dashed whitespace-nowrap text-[13px] font-medium border-[var(--text-tertiary)]'
        : `top-0 -right-8 size-6 rounded-full before:absolute before:right-full before:inset-y-0 before:w-3 border-[var(--border-default)] ${chromeVisibility}`;
    return (
        <button
            type="button"
            data-add-after={nodeId}
            onKeyDown={event => {
                // A keyboard press on + must not also select or open its node.
                if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
            }}
            onClick={(e: ClickEvent) => { e.stopPropagation(); onAddAfter(nodeId); }}
            onMouseDown={stopDown}
            className={`nodrag nopan absolute flex items-center justify-center shadow-sm border bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] hover:border-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${placement}`}
            title={label}
            aria-label={label}
        >
            {firstStep && <span aria-hidden="true" className="pointer-events-none absolute bottom-full left-1/2 h-5 border-l border-dashed border-[var(--text-tertiary)] @[820px]/canvas:bottom-1/2 @[820px]/canvas:left-auto @[820px]/canvas:right-full @[820px]/canvas:h-0 @[820px]/canvas:w-10 @[820px]/canvas:border-l-0 @[820px]/canvas:border-t" />}
            <Plus size={firstStep ? 16 : 14} aria-hidden="true" />
            {firstStep && label}
        </button>
    );
}

/**
 * ONE badge slot: the run status wins; otherwise the type's own. Only up close
 * — further out the border and ring already say it. In the top-right CORNER,
 * over the border, so the name row keeps its full width.
 */
export function BadgeSlot({ badgeText, badge, badges }: { badgeText: string | null; badge: ChromeBadge | null; badges: React.ReactNode }) {
    if (badge?.key === 'automations.card.badge_done' && badgeText) {
        return (
            <span className="absolute -top-2.5 right-2" data-testid="node-badge-slot">
                <span className="grid size-5 place-items-center rounded-full border-2 border-[var(--bg-card)] bg-[var(--success-ink)] text-[var(--bg-primary)] shadow-sm"
                    title={badgeText} data-testid="node-status-badge">
                    <Check size={12} strokeWidth={3} /><span className="sr-only">{badgeText}</span>
                </span>
            </span>
        );
    }
    return (
        <div className="absolute flex items-center gap-1 max-w-[120px] overflow-hidden [top:-10px] [right:8px]" data-testid="node-badge-slot">
            {badgeText ? (
                <span
                    className="truncate rounded-full px-2 py-px text-[11px] font-semibold leading-4" title={badgeText}
                    style={{ background: (badge as ChromeBadge).bg, color: (badge as ChromeBadge).fg }}
                    data-testid="node-status-badge"
                >
                    {badgeText}
                </span>
            ) : badges}
        </div>
    );
}

/**
 * Validation dot — 12px, outside the bottom-right corner. Two tones on
 * purpose: a warning-only node must not read as broken. The card itself stays
 * neutral; the message lives in the tooltip and in the step editor.
 */
export function ValidationDot({ issues, errCount, stepLabelById }: { issues: StepIssues | undefined; errCount: number; stepLabelById: Map<string, string> | null | undefined }) {
    return (
        <span
            className="absolute rounded-full border-2 border-[var(--bg-primary)]"
            style={{ right: -5, bottom: -5, width: 12, height: 12, background: errCount > 0 ? 'var(--error)' : 'var(--warning)' }}
            data-testid="node-validation-dot"
            data-tone={errCount > 0 ? 'error' : 'warning'}
            title={validationDotTitle(issues, stepLabelById)}
        />
    );
}

/**
 * What the validation dot says on hover. Two rules, both paid for:
 *
 * The SENTENCE comes first, and it says the names the author gave their steps.
 * The tooltip used to open with the server's validation code
 * (`ai_step.agent_unavailable: …`) — the one token in the line that explains
 * nothing to the person reading it — and the message behind it still carried
 * raw step ids (`Step code_a3f91b: …`) while the canvas pill, one pane away,
 * had already swapped those for labels (FloatingValidationPill →
 * humanizeIssueText). The same failure spoke two languages depending on where
 * you read it, so the author who clicked a pill BECAUSE it named their step
 * landed on a card talking about a hex id and reasonably concluded there were
 * two problems. Same helper on both surfaces now, so they cannot drift again.
 *
 * The CODE stays — demoted to the tail, in parentheses. It is what support
 * asks for, and this tooltip is the only place on the card with room for it;
 * deleting it would cap the power user to serve the beginner.
 */
function validationDotTitle(issues: StepIssues | undefined, stepLabelById: Map<string, string> | null | undefined): string {
    return [...(issues?.errors || []), ...(issues?.warnings || [])]
        .map((r: StepIssue) => {
            const sentence = humanizeIssueText(r.message, stepLabelById) || r.message || '';
            return r.code ? `${sentence} (${r.code})` : sentence;
        })
        .join('\n');
}
