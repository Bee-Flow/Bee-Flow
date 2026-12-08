/**
 * "Steps", on a task's screen: its fixed steps, what they may do, how they were tested, and the two decisions a phone
 * can make about them: test them once (reads real data, changes and sends nothing) and approve exactly the steps on
 * screen (their fingerprint). Where the steps are not made yet, or are older than the instructions, Bee makes them
 * (in the background; the task's status says "Making the steps" until it is done).
 *
 * A task without fixed steps (the AI or an agent works it out every run) shows nothing here. The web's
 * task/CoworkTaskSteps.tsx, task/CoworkTaskTested.tsx and task/CoworkPlannerWords.tsx.
 */

import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Markdown } from '@/shared/markdown';
import { useConfirm } from '@/shared/patterns';
import { Button, Card, Section, Spinner, Text, useToast } from '@/shared/ui';

import { PlanStepList } from './PlanStepList';
import { PlanTryProgress } from './PlanTryProgress';
import { useApprovePlan, useMakePlan, usePlan, usePlanTry, useStartPlanTry } from '../hooks/plan';
import { canApprove, canTry, plannerWordsOf, planMayDo, triedLines } from '../model/plan';
import type { PlanState } from '../model/planTypes';
import { approvedWords } from '../model/planWords';
import type { CoworkSchedule } from '../model/types';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.md },
        row: { flexDirection: 'row', gap: theme.spacing.sm, alignItems: 'center' },
        actions: { gap: theme.spacing.sm },
        card: { gap: theme.spacing.sm },
    });

/** The test this screen follows: the one it started, else one of exactly these steps that runs now. */
function useFollowedTry(id: string, plan: PlanState | undefined) {
    const [started, setStarted] = useState<string | null>(null);
    const running = plan?.tried?.status === 'running' && plan.tried.current ? plan.tried.tryId : null;
    const tryId = started ?? running;
    const state = usePlanTry(id, tryId);
    const done = state.data?.done === true;
    return { tryId, state: state.data, testing: !!tryId && !done, start: setStarted };
}

function usePlanActions(schedule: CoworkSchedule, onTryStarted: (tryId: string) => void) {
    const t = useTranslation();
    const { toast } = useToast();
    const confirm = useConfirm();
    const onError = (error: Error) => toast(describeError(error).message, 'error');
    const test = useStartPlanTry(schedule.id, onTryStarted, { onError });
    const make = useMakePlan(schedule.id, { onError });
    const approve = useApprovePlan(schedule.id, { onError, onApproved: (state) => toast(approvedWords(state.activation, schedule, t)) });
    const askApprove = async (plan: PlanState) => {
        const fingerprint = plan.draft?.fingerprint;
        if (!fingerprint) return;
        const may = planMayDo(plan, t);
        const nothing = t('cowork_task.may.nothing', 'Nothing');
        const ok = await confirm({
            title: t('mobile.cowork.plan.approve_title', 'Approve these steps?'),
            message: t('mobile.cowork.plan.approve_message', 'From now on every run follows exactly these steps. It may read: {read}. It may change: {change}. It may send: {send}.', {
                read: may.read.join(', ') || nothing,
                change: may.change.join(', ') || nothing,
                send: may.send.join(', ') || nothing,
            }),
            confirmLabel: t('cowork_task.tested.approve', 'Approve'),
        });
        if (ok) approve.mutate(fingerprint);
    };
    return { test, make, approve, askApprove };
}

/** Bee has not made the steps, making them failed, or they are older than the instructions: make them (again). */
function MakeSteps({ line, again, actions }: { line: string; again: boolean; actions: ReturnType<typeof usePlanActions> }) {
    const t = useTranslation();
    return (
        <>
            <Text variant="body" tone="secondary">
                {line}
            </Text>
            <Button
                label={again ? t('cowork_task.moment.make_again', 'Make the steps again') : t('cowork_task.moment.make', 'Make the steps')}
                onPress={() => actions.make.mutate()}
                loading={actions.make.isPending}
                testID="cowork-plan-make"
            />
        </>
    );
}

/** The steps' last test, in a line, with what the server lists as wrong under it. */
function TriedNote({ plan }: { plan: PlanState }) {
    const t = useTranslation();
    const lines = triedLines(plan.tried, t);
    const finding = plan.draft?.findings[0]?.message;
    if (!lines && !finding) return null;
    const tone = lines?.tone === 'ok' ? 'success' : lines?.tone === 'error' ? 'error' : 'warning';
    return (
        <View>
            {lines ? <Text variant="body" tone={tone}>{lines.line}</Text> : null}
            {[...(lines?.problems ?? []), ...(finding && !lines?.problems.length ? [finding] : [])].map((p) => (
                <Text key={p} variant="caption" tone="secondary">
                    {`• ${p}`}
                </Text>
            ))}
        </View>
    );
}

/** What the last test produced while its steps wait for approval: what its owner would have received. */
function WouldReceive({ plan }: { plan: PlanState }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const result = plan.upToDate ? null : plan.triedResult;
    if (!result?.text) return null;
    return (
        <Card style={styles.card}>
            <Text variant="label">{t('cowork_task.tested.heading', 'This is what you would have received')}</Text>
            <Text variant="caption" tone="tertiary">
                {t('cowork_task.tested.safe', 'From the test, on your real data. Nothing was sent.')}
            </Text>
            <Markdown value={result.text} />
        </Card>
    );
}

/** What Bee said about the steps it made, while they wait for a yes: what they do, and what of the instructions they leave out. */
function PlannerWords({ plan }: { plan: PlanState }) {
    const t = useTranslation();
    const words = plannerWordsOf(plan);
    if (!words) return null;
    return (
        <Text variant="body" tone="secondary" testID="cowork-planner-words">
            {`${t('cowork_task.planner_words', 'What Bee said about these steps')}: ${words}`}
        </Text>
    );
}

function needsMaking(schedule: CoworkSchedule, plan: PlanState): boolean {
    const wanted = schedule.setup?.steps === 'wanted' || schedule.setup?.steps === 'failed';
    return (!plan.automationId && wanted) || (!!plan.automationId && !plan.draft) || plan.stale || plan.job?.status === 'failed';
}

function makeLine(schedule: CoworkSchedule, plan: PlanState, t: ReturnType<typeof useTranslation>): string {
    if (plan.job?.kind === 'make' && plan.job.status === 'failed') {
        return plan.job.error
            ? t('cowork_task.orb.make_failed_why', 'I could not make the steps: {why}', { why: plan.job.error })
            : t('cowork_task.orb.make_failed', 'I could not make the steps. Tell me again what you need, in other words.');
    }
    if (plan.stale) return t('cowork_task.moment.stale', 'Your change is not in these steps yet. Make them again.');
    if (plan.automationId && !plan.draft) return t('cowork_needs.plan.gone', 'The automation of its plan is gone.');
    return t('cowork_task.moment.not_made', 'The steps are not made yet. Until they are, nothing runs.');
}

function PlanBody({ schedule, plan, live }: { schedule: CoworkSchedule; plan: PlanState; live: boolean }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const followed = useFollowedTry(schedule.id, plan);
    const actions = usePlanActions(schedule, followed.start);
    if (plan.job?.status === 'running') {
        return (
            <View style={styles.row}>
                <Spinner />
                <Text variant="body" tone="secondary">
                    {t('cowork_task.moment.making', 'I’m making the steps and test them once. Nothing is sent.')}
                </Text>
            </View>
        );
    }
    const making = needsMaking(schedule, plan);
    const busy = live || followed.testing;
    return (
        <View style={styles.root}>
            {making ? <MakeSteps line={makeLine(schedule, plan, t)} again={!!plan.automationId} actions={actions} /> : null}
            <PlannerWords plan={plan} />
            <WouldReceive plan={plan} />
            {plan.draft ? <PlanStepList plan={plan} /> : null}
            {followed.tryId ? <PlanTryProgress plan={plan} state={followed.state} /> : <TriedNote plan={plan} />}
            <View style={styles.actions}>
                {canApprove(plan) && !plan.stale ? (
                    <Button
                        label={t('cowork_task.tested.approve', 'Approve')}
                        disabled={busy}
                        loading={actions.approve.isPending}
                        onPress={() => void actions.askApprove(plan)}
                        testID="cowork-plan-approve"
                    />
                ) : null}
                {canTry(plan) ? (
                    <Button
                        label={t('cowork_task.steps.test', 'Test, sends nothing')}
                        variant="secondary"
                        disabled={busy}
                        loading={actions.test.isPending}
                        onPress={() => actions.test.mutate()}
                        testID="cowork-plan-test"
                    />
                ) : null}
            </View>
        </View>
    );
}

export function PlanSection({ schedule, live }: { schedule: CoworkSchedule; live: boolean }) {
    const t = useTranslation();
    const plan = usePlan(schedule.id);
    const data = plan.data;
    const wanted = schedule.setup?.steps === 'wanted' || schedule.setup?.steps === 'failed';
    if (!data || (!data.automationId && !wanted && data.job?.status !== 'running')) return null;
    return (
        <Section title={t('cowork_task.steps.heading', 'Steps')}>
            <PlanBody schedule={schedule} plan={data} live={live} />
        </Section>
    );
}
