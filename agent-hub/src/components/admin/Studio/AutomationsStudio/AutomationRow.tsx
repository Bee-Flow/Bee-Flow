import { Trash2, Bot } from 'lucide-react';
import React from 'react';
import { roleLabel } from './automationStatus';
import { rowMetaParts, type RowMetaPart } from './cardStatus';
import { TriggerTile, useRowMenu } from './OverviewBits';
import { useTranslation } from '@/hooks/useTranslation';
import { STATUS_TOKENS, tokenFor } from '@/components/shared/statusTokens';
import type { AutomationRecord } from './overviewModel';

/**
 * One row in the unified Automations sidebar. Used for both Automations and
 * Prompt Tasks; the parent tells us which `kind` so we can render the
 * right meta line and right-click menu items.
 *
 * Visual rules:
 *   - Mirrors SkillsStudio/AgentStudio: icon + name + meta + hover trash.
 *   - The status dot takes its colour from the shared status table
 *     (components/shared/statusTokens.ts), like the executions table and the
 *     run views. It used to carry its own bg-red-500/bg-amber-500/
 *     bg-emerald-500 ladder, which is how one Studio came to draw a running
 *     automation amber in the sidebar and blue in the executions list beside it.
 *   - The trigger is a tinted tile (triggerTone.ts), the same anchor the
 *     overview's cards and list rows carry, so a mail automation looks the
 *     same in the sidebar as in the gallery.
 *   - The meta line is short: the state in one word ("Draft", "Live · v3",
 *     "Paused", plus "2 changes not live"), then "Last run failed" or the
 *     trigger in a few words (cardStatus.rowMetaParts). The status dot sits
 *     on the tile's corner and only shows when it says something: live,
 *     running or failed.
 *   - An automation shared with the caller wears a role chip (Can run / Can
 *     view / Can edit), and the actions narrow to what that role may do:
 *     only the owner moves it to the trash, only owner and editors change it,
 *     and a viewer may still copy or export it.
 */
const TONE_CLASS: Record<string, string> = {
    draft: 'text-[var(--text-secondary)]',
    live: 'text-[var(--success-ink)]',
    paused: 'text-[var(--text-secondary)]',
    pending: 'text-[var(--warning-ink)]',
    failed: 'text-[var(--error-ink)] font-medium',
    trigger: 'text-[var(--text-secondary)]',
};

export interface AutomationRowProps {
    automation: AutomationRecord;
    kind?: string;
    selected?: boolean;
    onSelect?: () => void;
    onDuplicate?: () => unknown;
    onExportJson?: () => unknown;
    onCopyId?: () => unknown;
    onDelete?: () => unknown;
    onToggleActive?: () => unknown;
    onOpenRuns?: () => unknown;
    onMoveToFolder?: () => unknown;
    canManage?: boolean;
    liveRunning?: boolean;
}

export default function AutomationRow(props: AutomationRowProps) {
    const { automation, kind, selected, onSelect, liveRunning } = props;
    const { t } = useTranslation();
    const isAutomation = kind === 'automation';
    const isActive = !!automation.isActive;
    const { onContextMenu, kebab, menu, actions } = useRowMenu(props, isAutomation);
    const roleChip = roleLabel(actions.role, t);
    const statusParts: RowMetaPart[] = isAutomation ? rowMetaParts(automation, t) : [];
    const lastStatus = automation.lastStatus;
    // Live-running poll (from getActiveRuns) outranks the persisted
    // lastStatus so we get an n8n-style "● now executing" indicator
    // within ~5s of a run kicking off.
    // WHICH status the dot stands for is this row's decision; what that status
    // looks like is the table's. `tokenFor` rides along so the server's
    // `failed` spelling lands on the same red as `error`.
    //
    // A live run wears the same blue as a persisted `running` — they are the
    // same sentence, and the pulse is what adds the "right now". It used to be
    // --accent, which is org-brandable: on a green-branded tenant a running
    // automation and a finished one were one colour.
    //
    // Anything else on an active automation keeps the plain "this one is on"
    // green — an automation that has never run included. The dot's first job in
    // this sidebar is live-vs-paused, and grey on an active row reads as
    // switched off.
    const lastToken = tokenFor(lastStatus);
    //
    // A switched-off automation gets no dot at all: "Paused" / "Draft" in the
    // meta line says it, and a grey dot beside a grey word was noise.
    const dotToken = liveRunning
        ? STATUS_TOKENS.running
        : lastToken === STATUS_TOKENS.error
            ? lastToken
            : !isActive
                ? null
                : lastToken === STATUS_TOKENS.running
                    ? lastToken
                    : STATUS_TOKENS.success;
    const title = automation.title || (isAutomation ? t('studio_misc.overview.untitled_automation', 'Untitled automation') : t('studio_misc.row.untitled_task', 'Untitled task'));
    // The name first, so a title the narrow sidebar cut short can still be
    // read in full; then the description, when there is one. A blank
    // description falls away instead of adding an empty line.
    const description = (automation.description || '').trim();
    const tooltip = description && description !== title ? `${title}\n${description}` : title;

    const meta = isAutomation ? '' : taskMeta(automation);

    return (
        <>
            <div
                data-automation-id={automation.id}
                onContextMenu={onContextMenu}
                className={`group/row relative flex items-center rounded-lg text-sm transition-colors ${
                    selected ? 'bg-[var(--bg-tertiary)]' : 'hover:bg-[var(--bg-tertiary)]/70'
                }`}
            >
                <button
                    type="button"
                    onClick={onSelect}
                    aria-current={selected || undefined}
                    className="flex items-center flex-1 min-w-0 gap-2 pl-2 py-2 text-left rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
                    title={tooltip}
                >
                    <span aria-hidden="true" className="relative flex-shrink-0">
                        {isAutomation
                            ? <TriggerTile automation={automation} size="md" />
                            : <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[var(--bg-secondary)] text-[var(--text-secondary)]"><Bot size={13} aria-hidden="true" /></span>}
                        {dotToken && (
                            <span
                                data-testid="automation-row-dot"
                                aria-hidden="true"
                                className={`absolute -right-0.5 -bottom-0.5 w-2 h-2 rounded-full bg-current ring-2 ring-[var(--bg-primary)] ${dotToken.solid}${liveRunning ? ' animate-pulse' : ''}`}
                            />
                        )}
                    </span>
                    <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-1.5">
                            <span className="truncate font-medium text-[var(--text-primary)]">{title}</span>
                            {roleChip && (
                                <span
                                    data-testid="automation-role-chip"
                                    className="shrink-0 text-xs font-semibold text-[var(--text-secondary)] bg-[var(--bg-tertiary)] px-1 py-px rounded"
                                >
                                    {roleChip}
                                </span>
                            )}
                        </span>
                        {(statusParts.length > 0 || meta) && (
                            <span className="block text-xs text-[var(--text-secondary)] truncate" data-testid="automation-row-meta" title={metaText(statusParts, meta)}>
                                {statusParts.map((p, i) => (
                                    <React.Fragment key={p.tone}>
                                        {i > 0 && ' · '}
                                        <span data-status={p.tone} className={TONE_CLASS[p.tone]}>{p.text}</span>
                                    </React.Fragment>
                                ))}
                                {statusParts.length > 0 && meta ? ' · ' : ''}
                                {meta}
                            </span>
                        )}
                    </span>
                </button>
                {actions.onDelete && (
                    <button
                        type="button"
                        onClick={actions.onDelete}
                        title={t('automations.library.moveToTrash', 'Move to trash')}
                        aria-label={t('automations.library.moveToTrash', 'Move to trash')}
                        className="absolute right-9 flex size-8 items-center justify-center rounded-md bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--error-ink)] pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] [@media(hover:none)]:hidden"
                    >
                        <Trash2 size={15} aria-hidden="true" />
                    </button>
                )}
                {kebab}
            </div>
            {menu}
        </>
    );
}

/** The meta line as plain text, for its tooltip once the sidebar cuts it short. */
function metaText(statusParts: RowMetaPart[], meta: string) {
    return [...statusParts.map(p => p.text), meta].filter(Boolean).join(' · ');
}

function taskMeta(t: AutomationRecord) {
    const parts: string[] = [];
    if (t.repeatInterval) parts.push(t.repeatInterval);
    if (t.lastStatus) parts.push(t.lastStatus);
    return parts.join(' · ');
}
