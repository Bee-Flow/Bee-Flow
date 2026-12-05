/**
 * The plan in the conversation itself — the web's Builder/chat/PlanInlineCard:
 * "Plan v2 · 5 steps" with Open plan and Build this plan (Continue plan for a
 * paused or stopped build), a spinner line while it builds, one line once it
 * is built. Only a button builds: a typed "yes" gets a sentence back and this
 * card right under it.
 */

import React from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Button, Icon, Spinner, Text } from '@/shared/ui';

import { makeReviewCardStyles } from './cardStyles';
import { inlinePlanState } from './planModel';
import type { BuilderPlan } from './types';

export interface PlanInlineCardProps {
    plan: BuilderPlan | null | undefined;
    running: boolean;
    onOpen: () => void;
    onApprove: (pauseAfterStep: boolean) => void;
}

const makeStyles = (theme: Theme) => ({
    ...makeReviewCardStyles(theme),
    line: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm, paddingHorizontal: theme.spacing.lg, paddingVertical: theme.spacing.xs } satisfies ViewStyle,
});

export function PlanInlineCard({ plan, running, onOpen, onApprove }: PlanInlineCardProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const state = inlinePlanState(plan, running);
    if (!state || !plan) return null;
    const version = plan.version ?? '';
    if (state.kind === 'built') {
        return (
            <View style={styles.line} testID="plan-inline-card">
                <Icon name="CircleCheck" size={14} color={styles.ai.color} />
                <Text variant="caption" tone="secondary">{t('automations.assistant.plan_built_short', 'Plan v{version} built', { version })}</Text>
            </View>
        );
    }
    if (state.kind === 'building') {
        return (
            <View style={styles.line} testID="plan-inline-card" accessibilityRole="progressbar">
                <Spinner size="small" />
                <Text variant="caption">{t('automations.assistant.plan_building', 'Building plan v{version}…', { version })}</Text>
            </View>
        );
    }
    return (
        <View style={styles.card} testID="plan-inline-card">
            <View style={styles.head}>
                <View style={styles.tile}><Icon name="ClipboardList" size={16} color={styles.ai.color} /></View>
                <View style={styles.headText}>
                    {plan.title ? <Text variant="body" weight="semibold" numberOfLines={1}>{plan.title}</Text> : null}
                    <Text variant="caption" tone="tertiary">{t('automations.assistant.plan_card_summary', 'Plan v{version} · {count} steps', { version, count: plan.steps.length })}</Text>
                </View>
            </View>
            <View style={styles.foot}>
                <Button variant="ghost" size="sm" label={t('automations.assistant.plan_open', 'Open plan')} onPress={onOpen} testID="plan-open" />
                <Button
                    size="sm"
                    iconName="Hammer"
                    label={state.resume ? t('automations.assistant.continue_plan', 'Continue plan') : t('automations.assistant.build_plan', 'Build this plan')}
                    onPress={() => onApprove(plan.pauseAfterStep)}
                    testID="plan-build"
                />
            </View>
        </View>
    );
}
