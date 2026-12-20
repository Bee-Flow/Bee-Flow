/**
 * Branches are ordered lists, without their own graph edges. Use the same
 * addresses and edit operations as the outline, writing only the resulting
 * branches through the form so each action is a single undoable edit.
 */
import { useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { ToggleField } from '@/features/flow-editor/components/fields';
import { stepTypeLabel } from '@/features/flow-editor/components/nodeEditor/headerText';
import { StepActionsMenu } from '@/features/flow-editor/components/outline/StepActionsMenu';
import { stepIconName } from '@/features/flow-editor/components/outline/stepIcons';
import { stepEditorPath } from '@/features/flow-editor/components/outline/stepRoute';
import { NodePickerSheet } from '@/features/flow-editor/components/picker/NodePickerSheet';
import { canJoinFirstRead } from '@/features/flow-editor/formState';
import type { FlowDefinition, FlowStep, StepPayload } from '@/features/flow-editor/model';
import {
    branchesOf, childAddress, findAtAddress, insertStep, isNestedAddress, moveStep, removeStep, stepActions, updateAtAddress,
    type AddTarget, type StepActionId,
} from '@/features/flow-editor/model/outline';
import { useConfirm } from '@/shared/patterns';
import { Button, Icon, IconButton, ListRow, OptionRow, Text } from '@/shared/ui';

import { Band } from '../shared/Band';
import { Note } from '../shared/Note';
import { RowCard } from '../shared/RowCard';
import { Warn } from '../shared/Warn';
import type { StepEditorProps } from '../types';

function useBranchEditing({ ctx, step, draft, set }: StepEditorProps) {
    const t = useTranslation();
    const router = useRouter();
    const confirm = useConfirm();
    const [picking, setPicking] = useState<{ target: AddTarget; rows: unknown } | null>(null);
    const [menu, setMenu] = useState<string | null>(null);
    const address = ctx.stepAddress ?? step.id;
    const definition = updateAtAddress(ctx.definition, address, (current) => ({
        ...current, branches: Array.isArray(draft.branches) ? draft.branches : [], joinMode: draft.joinMode,
    }));
    const branches = branchesOf(findAtAddress(definition, address));
    const selected = menu ? findAtAddress(definition, menu) : null;
    const open = (id: string) => router.push(stepEditorPath(ctx.flowKey, id, null, ctx.flowlet));
    // Targets use the branch index. Close the picker if a new draft reordered the branches.
    const picker = picking && picking.rows === draft.branches ? picking.target : null;
    const setPicker = (target: AddTarget | null) => setPicking(target ? { target, rows: draft.branches } : null);

    // A confirmation can outlive the draft it describes (undo or an AI edit).
    const currentDraft = useRef<typeof draft | null>(draft);
    useEffect(() => {
        currentDraft.current = ctx.disabled ? null : draft;
        return () => { currentDraft.current = null; };
    }, [ctx.disabled, draft]);
    const commit = (next: FlowStep[][]) => {
        if (ctx.disabled || currentDraft.current !== draft) return false;
        set('branches', next);
        return true;
    };
    const apply = (next: FlowDefinition) => {
        const group = findAtAddress(next, address);
        return group && next !== definition && commit(branchesOf(group));
    };
    const add = (payload: StepPayload, target: AddTarget) => {
        setPicker(null);
        if (ctx.disabled || target !== picker || target.kind !== 'inline' || target.container !== address) return;
        const result = insertStep(definition, target, payload);
        if (!result.address || !isNestedAddress(result.address)) return;
        if (apply(result.definition)) open(result.address);
    };
    const move = (from: number, to: number) => {
        const next = branches.slice();
        const branch = next[from];
        if (!branch || !next[to]) return;
        next.splice(from, 1);
        next.splice(to, 0, branch);
        commit(next);
    };
    const remove = async (index: number) => {
        if (ctx.disabled || branches.length <= 2) return;
        if (branches[index]?.length && !(await confirm({
            title: t('automation_parallel.remove', 'Remove branch {number}', { number: index + 1 }),
            message: t('automation_mobile_parallel.remove_branch', 'This removes all steps in the branch. Later branches move up one place. Check any steps that use their results.'),
            confirmLabel: t('common.remove', 'Remove'),
        }))) return;
        commit(branches.filter((_, i) => i !== index));
    };
    const act = async (action: StepActionId) => {
        if (!menu || !selected) return;
        if (action === 'open') return open(menu);
        if (ctx.disabled) return;
        if (action === 'moveUp' || action === 'moveDown') apply(moveStep(definition, menu, action === 'moveUp' ? 'up' : 'down'));
        if (action === 'delete' && await confirm({
            title: t('automations.loop_body_editor.remove_step', 'Remove step'),
            message: t('automation_mobile_parallel.remove_step', 'Remove “{name}” and any steps it contains?', { name: selected.label || stepTypeLabel(selected, t) }),
            confirmLabel: t('common.remove', 'Remove'),
        })) apply(removeStep(definition, menu));
    };
    return {
        address, branches, definition, ctx, first: draft.joinMode === 'firstSuccess', open, picker, setPicker, menu, setMenu,
        selected, add, move, remove, act, append: () => commit([...branches, []]),
    };
}

type Editing = ReturnType<typeof useBranchEditing>;

function HeldStep({ editing, row, index }: { editing: Editing; row: FlowStep; index: number }) {
    const styles = useThemedStyles(makeStyles);
    const t = useTranslation();
    const name = row.label || stepTypeLabel(row, t);
    const address = childAddress(editing.address, row.id);
    return (
        <View style={styles.row}>
            <View style={styles.grow}>
                <ListRow
                    title={name}
                    subtitle={`${index + 1} · ${stepTypeLabel(row, t)}`}
                    leading={<Icon name={stepIconName(row)} size={18} color={styles.glyph.color} />}
                    onPress={() => editing.open(address)}
                    testID={`parallel-step-${row.id}`}
                />
            </View>
            <IconButton
                icon={<Icon name="Ellipsis" size={18} color={styles.glyph.color} />}
                accessibilityLabel={t('automation_mobile_parallel.actions', 'Actions for {name}', { name })}
                disabled={editing.ctx.disabled}
                onPress={() => editing.setMenu(address)}
                testID={`parallel-actions-${row.id}`}
            />
        </View>
    );
}

function Branch({ editing, index, rows }: { editing: Editing; index: number; rows: FlowStep[] }) {
    const t = useTranslation();
    const number = index + 1;
    const count = editing.branches.length;
    return (
        <RowCard
            title={t('automation_parallel.branch', 'Branch {number}', { number })}
            disabled={editing.ctx.disabled}
            onMoveUp={index ? () => editing.move(index, index - 1) : null}
            onMoveDown={number < count ? () => editing.move(index, index + 1) : null}
            onRemove={count > 2 ? () => void editing.remove(index) : null}
            removeLabel={t('automation_parallel.remove', 'Remove branch {number}', { number })}
            testID={`parallel-branch-${number}`}
        >
            {!rows.length && <Note>{t('automation_parallel.branch_empty', 'Add a step to this branch.')}</Note>}
            {rows.map((row, i) => <HeldStep key={row.id} row={row} index={i} editing={editing} />)}
            <Button
                label={t('automations.ribbon.search_label', 'Add a step')}
                size="sm" variant="ghost" iconName="Plus"
                disabled={editing.ctx.disabled || (editing.first && rows.length > 0)}
                onPress={() => editing.setPicker({ kind: 'inline', container: editing.address, branch: index, index: rows.length })}
                testID={`parallel-add-step-${number}`}
            />
        </RowCard>
    );
}

function JoinOptions({ draft, ctx, set, step }: StepEditorProps) {
    const t = useTranslation();
    const first = draft.joinMode === 'firstSuccess';
    const strict = draft.failOnAnyBranchError === true;
    const allowed = canJoinFirstRead(draft.branches);
    const restricted = t('automation_parallel.restricted', 'To use the first response, add one active HTTP GET in each of at least two branches. Turn off pagination, per-item runs and table storage.');
    return (
        <>
            <Text weight="semibold">{t('automation_parallel.join', 'Continue after')}</Text>
            <OptionRow
                label={t('automation_parallel.all', 'All branches finish')} selected={!first}
                onPress={() => set('joinMode', 'all')} disabled={ctx.disabled} testID="parallel-all"
            />
            <OptionRow
                label={t('automation_parallel.first', 'First accepted HTTP response')} selected={first}
                onPress={() => set('joinMode', 'firstSuccess')} disabled={ctx.disabled || !allowed} testID="parallel-first"
            />
            {!allowed && (first ? <Warn>{restricted}</Warn> : <Note>{restricted}</Note>)}
            {!first && (
                <ToggleField
                    label={t('automation_parallel.group_failure', 'Fail the group if any branch fails')}
                    onChange={(v) => set('failOnAnyBranchError', v)} value={strict} disabled={ctx.disabled} testID="parallel-strict"
                />
            )}
            {first ? allowed && (
                <Note>{t('automation_parallel.early', 'Each endpoint gets one attempt. The first accepted response stops the other reads. HTTP 200–299 is accepted unless you set different status codes. The group fails if every request fails.')}</Note>
            ) : (
                <Note>{strict
                    ? t('automation_parallel.strict', 'If a branch fails or times out, the others finish. The group then fails once. Completed work is kept.')
                    : t('automation_parallel.partial', 'If a branch fails or times out, the others finish. The run continues with a status and result or error for each branch.')}</Note>
            )}
            {!isNestedAddress(ctx.stepAddress ?? step.id) && (first || strict) && (
                <Note>{t('automation_mobile_parallel.recover', 'In the outline, add a step under On error to handle a group failure.')}</Note>
            )}
            <Note>{t('automation_parallel.result', 'Use the result in the next step')}</Note>
            <Text variant="code" tone="secondary" selectable>
                {first ? `steps.${step.id}.output.winner.output` : `steps.${step.id}.output.branches[0].output`}
            </Text>
        </>
    );
}

export function ParallelEditor(editor: StepEditorProps) {
    const t = useTranslation();
    const editing = useBranchEditing(editor);
    const { ctx, definition, menu, selected } = editing;
    const actions = menu ? stepActions(definition, menu, { locked: ctx.disabled, canRun: false }) : [];
    return (
        <Band editor={editor} sectionKey="config" title={t('automation_parallel.title', 'Parallel branches')} defaultOpen>
            <Note>{t('automation_parallel.order', 'Branches start together. Within a branch, steps run from top to bottom. Each branch returns its last result. Moving a branch changes its result index.')}</Note>
            {editing.branches.map((rows, index) => (
                <Branch key={rows.length ? `step-${rows[0]?.id}` : `empty-${index}`} rows={rows} index={index} editing={editing} />
            ))}
            <Button
                label={t('automation_parallel.add', 'Add branch')} variant="secondary" iconName="Plus"
                disabled={ctx.disabled} onPress={editing.append} testID="parallel-add"
            />
            <JoinOptions {...editor} />
            <NodePickerSheet
                target={ctx.disabled ? null : editing.picker} definition={definition} catalog={ctx.catalog} flowlet={ctx.flowlet}
                onClose={() => editing.setPicker(null)} onPick={editing.add}
            />
            <StepActionsMenu
                title={selected ? selected.label || stepTypeLabel(selected, t) : null}
                actions={actions.filter((a) => ['open', 'moveUp', 'moveDown', 'delete'].includes(a.id))}
                onClose={() => editing.setMenu(null)} onAction={(action) => void editing.act(action)}
            />
        </Band>
    );
}

const makeStyles = (theme: Theme) => ({
    row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs } satisfies ViewStyle,
    grow: { flex: 1, minWidth: 0 } satisfies ViewStyle,
    glyph: { color: theme.colors.textSecondary },
});
