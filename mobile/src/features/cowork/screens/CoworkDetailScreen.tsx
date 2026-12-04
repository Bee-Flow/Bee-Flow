/**
 * One piece of delegated work.
 *
 * The screen a Cowork notification should have opened all along. Until it
 * existed, `/app/cowork/:taskId` was translated to `/tasks` (see
 * `src/features/notifications/model/route.ts`), which lists a different store
 * from `cowork_schedules` — so the app badged a notification "Cowork" and then
 * opened a screen that structurally could not contain the item.
 *
 * Stop, pause, run-now and delete are here because they are what a person wants
 * from a phone when something is running without them (components/TaskActions).
 * The status word says why a task is off; only a task its owner paused offers
 * Resume. Editing the prompt is desktop work and says so.
 */

import { Stack } from 'expo-router';
import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { ErrorState, LoadingState, Screen, ScreenHeader, Section, Text, useToast } from '@/shared/ui';

import { DeskSection } from '../components/DeskSection';
import { FailedRunCard } from '../components/FailedRunCard';
import { MailDraftsSection } from '../components/MailDraftsSection';
import { PeopleSection } from '../components/PeopleSection';
import { PlanSection } from '../components/PlanSection';
import { ProposalsSection } from '../components/ProposalsSection';
import { ReviewCard } from '../components/ReviewCard';
import { ScheduleHistory } from '../components/ScheduleHistory';
import { ScheduleSummary } from '../components/ScheduleSummary';
import { TargetSection } from '../components/TargetSection';
import { TaskActions, useScheduleActions, type ScheduleActions } from '../components/TaskActions';
import { TaskBee } from '../components/TaskBee';
import { useResolveReview } from '../hooks/mutations';
import { useSchedule, useScheduleRuns } from '../hooks/queries';
import { useTaskStatus } from '../hooks/useTaskStatus';
import { isMailTask } from '../model/mailDrafts';
import { waitingReview } from '../model/review';
import { isLiveStatus } from '../model/taskStatus';
import type { CoworkRun, CoworkSchedule, ReviewAction } from '../model/types';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        content: { paddingHorizontal: theme.spacing.lg, paddingBottom: theme.spacing.xxxl, gap: theme.spacing.xl },
    });

/**
 * Stop was pressed and the run it stopped has not ended yet: held per run count, so a run started after it is
 * never shown as being stopped (the web's stopping.ts).
 */
function useStopping(schedule: CoworkSchedule | null | undefined) {
    const [at, setAt] = React.useState<number | null>(null);
    const stopping = !!schedule && at === schedule.runCount;
    return { stopping, mark: () => setAt(schedule?.runCount ?? null) };
}

/** The review a run waits on, as one card on top; answering it sends the agent on. */
function WaitingReviewCard({ scheduleId, runs }: { scheduleId: string; runs: CoworkRun[] | undefined }) {
    const { toast } = useToast();
    const [pending, setPending] = React.useState<ReviewAction | null>(null);
    const waiting = waitingReview(runs);
    const resolve = useResolveReview(scheduleId, waiting?.runId ?? '', {
        onError: (error) => toast(describeError(error).message, 'error'),
    });
    if (!waiting) return null;
    const act = (action: ReviewAction, answer: string) => {
        setPending(action);
        resolve.mutate({ action, answer }, { onSettled: () => setPending(null) });
    };
    return <ReviewCard review={waiting.review} pending={pending} onAct={act} />;
}

function CoworkDetailBody({
    schedule,
    runs,
    actions,
    stopping,
}: {
    schedule: CoworkSchedule;
    runs: CoworkRun[] | undefined;
    actions: ScheduleActions;
    stopping: boolean;
}) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const work = stopping ? 'stopping' : null;
    const status = useTaskStatus(schedule, work) ?? 'scheduled';
    return (
        <ScrollView contentContainerStyle={styles.content}>
            <WaitingReviewCard scheduleId={schedule.id} runs={runs} />
            <FailedRunCard scheduleId={schedule.id} />
            <ProposalsSection scheduleId={schedule.id} />

            <ScheduleSummary schedule={schedule} work={work} />

            <Section title={t('cowork.edit.what_it_does', 'What it does')}>
                <Text variant="body" tone="secondary" selectable>
                    {schedule.prompt}
                </Text>
            </Section>

            <PlanSection schedule={schedule} live={isLiveStatus(status)} />

            <TaskBee scheduleId={schedule.id} live={isLiveStatus(status)} />

            <TargetSection scheduleId={schedule.id} />

            <PeopleSection id={schedule.id} title={schedule.title} />

            <DeskSection id={schedule.id} title={schedule.title} />

            <TaskActions schedule={schedule} status={status} actions={actions} />

            {isMailTask(schedule) ? <MailDraftsSection id={schedule.id} /> : null}

            <ScheduleHistory scheduleId={schedule.id} runCount={schedule.runCount} runs={runs} />

            <Text variant="caption" tone="tertiary">
                {t('mobile.cowork.edit_on_web', 'Changing what this asks for is desktop work — open it in the web app.')}
            </Text>
        </ScrollView>
    );
}

export function CoworkDetailScreen({ id }: { id: string }) {
    const t = useTranslation();
    const schedule = useSchedule(id);
    const data = schedule.data;
    const stop = useStopping(data);
    const status = useTaskStatus(data);
    const runs = useScheduleRuns(id, !!status && isLiveStatus(status));
    const actions = useScheduleActions(id, stop.mark);

    let body: React.ReactElement;
    if (schedule.isLoading) {
        body = <LoadingState />;
    } else if (schedule.isError || !data) {
        body = <ErrorState error={schedule.error} onRetry={() => void schedule.refetch()} />;
    } else {
        body = <CoworkDetailBody schedule={data} runs={runs.data} actions={actions} stopping={stop.stopping && !!status && isLiveStatus(status)} />;
    }

    return (
        <Screen edges={['top']}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title={data?.title ?? t('sidebar.cowork', 'Cowork')} showBack />
            {body}
        </Screen>
    );
}
