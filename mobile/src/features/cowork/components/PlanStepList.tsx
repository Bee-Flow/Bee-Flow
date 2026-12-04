/**
 * A task's fixed steps in the order they run, each with its word (Reads, Changes, Sends to …, AI writes or decides)
 * and its app, never a tool name; a step changed since the last approval is marked. Then what the steps may read,
 * change and send. The web's task/CoworkTaskFlow.tsx and the MayList of task/CoworkTaskSteps.tsx, as rows.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Badge, InfoRow, ListRow, Text } from '@/shared/ui';

import { planMayDo, planSteps, stepWord, type TaskStep } from '../model/plan';
import type { PlanState } from '../model/planTypes';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.xs },
        inLoop: { paddingLeft: theme.spacing.lg },
    });

function StepRow({ step, number }: { step: TaskStep; number: number }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const word = stepWord(step, t);
    return (
        <View style={step.depth > 0 ? styles.inLoop : undefined}>
            <ListRow
                title={`${number}. ${step.title}`}
                subtitle={step.app ? `${word} · ${step.app}` : word}
                wrapTitle
                chevron={false}
                trailing={step.changed ? <Badge label={t('cowork_task.steps.changed', 'Changed')} tone="warning" /> : undefined}
            />
        </View>
    );
}

export function PlanStepList({ plan }: { plan: PlanState }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const steps = planSteps(plan, t);
    const may = planMayDo(plan, t);
    const nothing = t('cowork_task.may.nothing', 'Nothing');
    const list = (items: string[]) => (items.length > 0 ? items.join(', ') : nothing);
    return (
        <View style={styles.root} testID="cowork-plan-steps">
            <Text variant="caption" tone="tertiary">
                {t('cowork_task.steps.lead_same', 'The same steps on every run, from top to bottom.')}
            </Text>
            {steps.map((step, i) => (
                <StepRow key={step.id} step={step} number={i + 1} />
            ))}
            <InfoRow label={t('cowork_task.may.read', 'May read')} value={list(may.read)} />
            <InfoRow label={t('cowork_task.may.change', 'May change')} value={list(may.change)} />
            <InfoRow label={t('cowork_task.may.send', 'May send')} value={list(may.send)} />
        </View>
    );
}
