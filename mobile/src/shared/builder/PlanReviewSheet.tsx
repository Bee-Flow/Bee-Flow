/**
 * The plan to review — the web's Builder/chat/PlanReview.tsx as a tall sheet:
 * title and goal, the steps (numbered), what it assumes, what is needed, how
 * it will be tested, the tables it creates or uses, and at the foot "Pause
 * after each step", Discard and Build this plan (Continue plan for a paused
 * or stopped build; a built plan only closes). Every line can be commented
 * on: the caller puts the comment prompt in its composer.
 */

import React, { useState } from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { InlineMarkdown } from '@/shared/markdown';
import { Button, Icon, Sheet, Text, ToggleRow } from '@/shared/ui';

import { makeReviewCardStyles } from './cardStyles';
import { planReviewState, planSections, planWaitingText, type PlanSection, type PlanSectionKey } from './planModel';
import type { BuilderPlan, PlanTable } from './types';

export interface PlanReviewSheetProps {
    visible: boolean;
    plan: BuilderPlan | null;
    running: boolean;
    onClose: () => void;
    onApprove: (pauseAfterStep: boolean) => void;
    onReject?: (() => void) | null;
    onComment?: ((section: PlanSectionKey, index: number, line: string) => void) | null;
}

const makeStyles = (theme: Theme) => ({
    ...makeReviewCardStyles(theme),
    page: { gap: theme.spacing.md, paddingBottom: theme.spacing.md } satisfies ViewStyle,
    intro: { gap: theme.spacing.sm, paddingHorizontal: theme.spacing.lg } satisfies ViewStyle,
    line: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing.md, paddingVertical: theme.spacing.sm } satisfies ViewStyle,
    lineText: { flex: 1 } satisfies ViewStyle,
    number: { width: 28, height: 28, borderRadius: theme.radii.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.bgSecondary } satisfies ViewStyle,
    dot: { width: 6, height: 6, marginTop: 8, borderRadius: 3, backgroundColor: theme.colors.textTertiary } satisfies ViewStyle,
    footer: { gap: theme.spacing.sm } satisfies ViewStyle,
    buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: theme.spacing.sm } satisfies ViewStyle,
});

type Styles = ReturnType<typeof makeStyles>;

function SectionCard({ section, running, onComment, styles }: {
    section: PlanSection; running: boolean; onComment: PlanReviewSheetProps['onComment']; styles: Styles;
}) {
    const t = useTranslation();
    const comment = t('automations.assistant.comment', 'Comment on this line');
    return (
        <View style={styles.card}>
            <View style={styles.head}>
                <Icon name={section.icon} size={16} color={section.key === 'steps' ? styles.ai.color : styles.glyph.color} />
                <Text variant="body" weight="semibold" style={styles.lineText}>{section.title}</Text>
                <Text variant="caption" tone="tertiary">{String(section.lines.length)}</Text>
            </View>
            <View style={styles.body}>
                {section.lines.map((line, i) => (
                    <View key={`${section.key}-${i}`} style={styles.line}>
                        {section.key === 'steps'
                            ? <View style={styles.number}><Text variant="caption" weight="semibold" style={styles.ai}>{String(i + 1).padStart(2, '0')}</Text></View>
                            : <View style={styles.dot} />}
                        <InlineMarkdown value={line} variant="body" style={styles.lineText} />
                        {onComment ? (
                            <Pressable onPress={() => onComment(section.key, i, line)} disabled={running} accessibilityRole="button" accessibilityLabel={comment} hitSlop={8}>
                                <Icon name="MessageSquare" size={16} color={styles.glyph.color} />
                            </Pressable>
                        ) : null}
                    </View>
                ))}
            </View>
        </View>
    );
}

const named = (list: readonly PlanTable[]) => list.filter((d) => d.name);

function TablesCard({ plan, styles }: { plan: BuilderPlan; styles: Styles }) {
    const t = useTranslation();
    const created = named(plan.datatables);
    const used = named(plan.useDatatables);
    if (!created.length && !used.length) return null;
    return (
        <View style={styles.card} testID="plan-tables">
            <View style={styles.body}>
                {created.length ? <Text variant="body" weight="semibold">{t('automations.assistant.plan_tables', 'Tables to create')}</Text> : null}
                {created.map((table, i) => (
                    <View key={`${table.name}-${i}`}>
                        <Text variant="body">{table.name}</Text>
                        {table.fields.length ? <Text variant="caption" tone="tertiary">{table.fields.map((f) => `${f.name} · ${f.type}`).join(', ')}</Text> : null}
                    </View>
                ))}
                {used.length ? <Text variant="body" weight="semibold">{t('automations.assistant.plan_existing_tables', 'Existing tables used')}</Text> : null}
                {used.map((table) => <Text key={table.id || table.key || table.name} variant="body">{table.name}</Text>)}
            </View>
        </View>
    );
}

function Footer({ plan, running, onApprove, onReject, onClose, styles }: Omit<PlanReviewSheetProps, 'visible' | 'plan' | 'onComment'> & { plan: BuilderPlan; styles: Styles }) {
    const t = useTranslation();
    const [pauseAfterStep, setPauseAfterStep] = useState(plan.pauseAfterStep);
    const state = planReviewState(plan, running);
    if (state.built) {
        return (
            <View style={styles.buttons}>
                <Text variant="caption" tone="secondary" style={styles.lineText}>{t('automations.assistant.plan_built_short', 'Plan v{version} built', { version: plan.version ?? '' })}</Text>
                <Button variant="ghost" size="sm" label={t('automations.assistant.plan_close', 'Close')} onPress={onClose} />
            </View>
        );
    }
    if (!state.canBuild) return null;
    return (
        <View style={styles.footer}>
            <Text variant="caption" tone="secondary">{planWaitingText(t, plan.status, state.stopped)}</Text>
            <ToggleRow gutter={false} label={t('automations.assistant.pause_each', 'Pause after each step')} value={pauseAfterStep} onValueChange={setPauseAfterStep} disabled={running} testID="plan-pause" />
            <View style={styles.buttons}>
                {onReject && !state.stopped ? <Button variant="ghost" size="sm" label={t('automations.assistant.discard', 'Discard')} onPress={onReject} disabled={running} testID="plan-reject" /> : null}
                <Button
                    size="sm"
                    iconName="Hammer"
                    label={state.paused || state.stopped ? t('automations.assistant.continue_plan', 'Continue plan') : t('automations.assistant.build_plan', 'Build this plan')}
                    onPress={() => onApprove(pauseAfterStep)}
                    disabled={running}
                    testID="plan-approve"
                />
            </View>
        </View>
    );
}

export function PlanReviewSheet({ visible, plan, running, onClose, onApprove, onReject = null, onComment = null }: PlanReviewSheetProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    if (!plan) return null;
    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={t('automations.assistant.plan', 'Plan')}
            subtitle={plan.version != null ? `v${plan.version}` : undefined}
            tall
            footer={<Footer key={plan.id} plan={plan} running={running} onApprove={onApprove} onReject={onReject} onClose={onClose} styles={styles} />}
        >
            <View style={styles.page} testID="plan-review">
                <View style={styles.intro}>
                    <Text variant="title">{plan.title}</Text>
                    {plan.goal ? <Text variant="body" tone="secondary">{plan.goal}</Text> : null}
                </View>
                {planSections(plan, t).map((section) => (
                    <SectionCard key={section.key} section={section} running={running} onComment={onComment} styles={styles} />
                ))}
                <TablesCard plan={plan} styles={styles} />
            </View>
        </Sheet>
    );
}
