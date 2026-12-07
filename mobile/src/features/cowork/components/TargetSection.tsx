/**
 * "Target to track" on a task's screen: what it should achieve in one sentence, and the check that counts it after
 * every run. Saving the sentence has Cowork draft the check; it counts nothing until its owner approves it, and it only
 * ever reads. While it waits for a yes, what Bee said about it when it drafted it is one line beside it. Removing the
 * target asks first. The web's task/TaskSetTarget.tsx.
 */

import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { useConfirm } from '@/shared/patterns';
import { Button, Card, Section, Text, TextField, useToast } from '@/shared/ui';

import { useGoal, useGoalActions } from '../hooks/goal';
import { canApproveCheck, checkLine, checkWordsOf, goalCountText, type CoworkGoal } from '../model/target';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.sm },
        state: { gap: theme.spacing.xs },
        actions: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
    });

function TargetState({ goal, busy, onApprove }: { goal: CoworkGoal; busy: boolean; onApprove: (fingerprint: string) => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const check = goal.check;
    const words = checkWordsOf(goal);
    return (
        <Card style={styles.state} testID="cowork-target-state">
            <Text variant="label">{`${goal.sentence}: ${goalCountText(goal.count, t)}`}</Text>
            <Text variant="caption" tone="secondary">
                {checkLine(goal, t)}
            </Text>
            {words ? (
                <Text variant="caption" tone="secondary" testID="cowork-goal-check-words">
                    {`${t('cowork_task.goal.check_words', 'What Bee said about this check')}: ${words}`}
                </Text>
            ) : null}
            {check && canApproveCheck(goal) ? (
                <Button label={t('cowork_task.goal.approve', 'Approve the check')} size="sm" variant="secondary" disabled={busy} onPress={() => onApprove(check.fingerprint)} testID="cowork-target-approve" />
            ) : null}
        </Card>
    );
}

export function TargetSection({ scheduleId }: { scheduleId: string }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const confirm = useConfirm();
    const goal = useGoal(scheduleId).data ?? null;
    const actions = useGoalActions(scheduleId, (error) => toast(describeError(error).message, 'error'));
    const [typed, setTyped] = useState<string | null>(null);
    const sentence = (typed ?? goal?.sentence ?? '').trim();
    const askRemove = async () => {
        const ok = await confirm({
            title: t('cowork_task.target.remove', 'Remove target'),
            message: t('mobile.cowork.target.remove_message', 'It stops counting, and what it counted is removed with it.'),
            confirmLabel: t('cowork_task.target.remove', 'Remove target'),
            tone: 'destructive',
        });
        if (ok) actions.remove.mutate(undefined, { onSuccess: () => setTyped('') });
    };
    return (
        <Section title={t('cowork_task.target.heading', 'Target to track')}>
            <View style={styles.root}>
                <TextField
                    label={t('cowork_task.goal.label', 'What should this assignment achieve? One sentence.')}
                    placeholder={t('cowork_task.goal.placeholder', 'Every supplier mail answered within two working days')}
                    value={typed ?? goal?.sentence ?? ''}
                    onChangeText={setTyped}
                    maxLength={500}
                    testID="cowork-target-sentence"
                />
                {goal ? <TargetState goal={goal} busy={actions.busy} onApprove={(fp) => actions.approve.mutate(fp)} /> : null}
                <Text variant="caption" tone="tertiary">
                    {t('cowork_task.goal.holidays', 'Working days are Monday to Friday. Public holidays count as working days.')}
                </Text>
                <View style={styles.actions}>
                    <Button
                        label={actions.draft.isPending ? t('cowork_task.goal.drafting', 'Drafting the check…') : t('cowork_task.target.save', 'Save target')}
                        size="sm"
                        variant="secondary"
                        disabled={actions.busy || !sentence || goal?.sentence === sentence}
                        onPress={() => actions.save.mutate({ sentence, targetPercent: goal?.targetPercent })}
                        testID="cowork-target-save"
                    />
                    {goal ? (
                        <Button label={t('cowork_task.target.remove', 'Remove target')} size="sm" variant="ghost" disabled={actions.busy} onPress={() => void askRemove()} testID="cowork-target-remove" />
                    ) : null}
                </View>
            </View>
        </Section>
    );
}
