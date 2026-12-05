/**
 * What Cowork proposes for a task's steps, on its screen: each repair or change that waits (approve, or put it
 * aside), the offer to run a steady step without AI, and once such a change is the plan, a line with Undo (bring the
 * steps back as they were approved before, behind a question). Nothing shows while there is nothing to decide.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { useConfirm } from '@/shared/patterns';
import { Button, Card, Text, useToast } from '@/shared/ui';

import { ProposalCard } from './ProposalCard';
import { useProposalActions, useProposals } from '../hooks/proposals';
import { autoFixed, madeFixed, openOffer, openRepairs, type CoworkProposal } from '../model/proposals';

const makeStyles = (theme: Theme) => StyleSheet.create({ root: { gap: theme.spacing.md }, card: { gap: theme.spacing.sm } });

/** A change that is the plan now and can be undone, in a sentence. */
function undoLine(p: CoworkProposal, t: TranslateFn): string {
    if (p.kind === 'fixed_step') return t('cowork_task.offer.noai_done', "'{step}' now runs without AI. Faster, and it costs nothing.", { step: p.stepTitle ?? '' });
    return t('mobile.cowork.proposal.fixed_by_itself', 'Cowork fixed a step by itself. You can undo that.');
}

function UndoNote({ p, busy, onUndo }: { p: CoworkProposal; busy: boolean; onUndo: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <Card testID="cowork-proposal-undo-note" style={styles.card}>
            <Text variant="body" tone="secondary">{undoLine(p, t)}</Text>
            <Button label={busy ? t('cowork_task.undoing', 'Undoing…') : t('cowork_task.undo', 'Undo')} size="sm" variant="secondary" disabled={busy} onPress={onUndo} testID="cowork-proposal-undo" />
        </Card>
    );
}

export function ProposalsSection({ scheduleId }: { scheduleId: string }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const confirm = useConfirm();
    const list = useProposals(scheduleId).data;
    const actions = useProposalActions(scheduleId, { onError: (error) => toast(describeError(error).message, 'error') });
    const open = [...openRepairs(list), ...[openOffer(list)].filter((p): p is CoworkProposal => !!p)];
    const undoable = open.length > 0 ? null : (madeFixed(list) ?? autoFixed(list));
    const busy = actions.approve.isPending || actions.dismiss.isPending || actions.restore.isPending;
    if (open.length === 0 && !undoable) return null;
    const askUndo = async (p: CoworkProposal) => {
        if (p.undoVersion === null) return;
        const ok = await confirm({
            title: t('cowork_task.undo', 'Undo'),
            message: t('cowork_task.changes.restore_hint', 'Restore brings back the steps as they were approved then. Nothing else of the assignment changes.'),
            confirmLabel: t('cowork_task.undo', 'Undo'),
        });
        if (ok) actions.restore.mutate(p.undoVersion);
    };
    return (
        <View style={styles.root}>
            {open.map((p) => (
                <ProposalCard key={p.id} proposal={p} busy={busy} onApprove={() => actions.approve.mutate(p)} onDismiss={() => actions.dismiss.mutate(p.id)} />
            ))}
            {undoable ? <UndoNote p={undoable} busy={actions.restore.isPending} onUndo={() => void askUndo(undoable)} /> : null}
        </View>
    );
}
