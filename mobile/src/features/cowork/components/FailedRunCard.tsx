/**
 * The last run of a task failed: what the server says about it, and the way to put that run aside once its owner
 * needs no more of it (POST /api/cowork/:id/runs/:runId/review {action:'dismiss'}). The web offers the same on its
 * fix card (CoworkNeedFix.tsx "Put this aside"). Running it again is TaskActions' Run now.
 */

import React from 'react';
import { StyleSheet } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Button, Card, Text, useToast } from '@/shared/ui';

import { useResolveReview } from '../hooks/mutations';
import { useNeedsYou } from '../hooks/queries';
import type { CoworkNeed } from '../model/types';

const makeStyles = (theme: Theme) => StyleSheet.create({ card: { gap: theme.spacing.sm } });

/** The needs about a run that went wrong, each with the web fix card's title for it. */
const RUN_PROBLEMS: Readonly<Record<string, readonly [string, string]>> = {
    failed: ['cowork_home.fix.failed', 'The last run failed.'],
    incomplete: ['cowork_home.fix.incomplete', 'The last run did not do its work: a step found nothing to work on.'],
    ai_failed: ['cowork_home.fix.ai_verdict', 'Bee said it could not do the last run.'],
};

/** The run problem of this task that can be put aside, if there is one. */
export function failedRunNeed(needs: readonly CoworkNeed[] | undefined, scheduleId: string): (CoworkNeed & { runId: string }) | null {
    const need = needs?.find((n) => n.itemId === scheduleId && n.kind in RUN_PROBLEMS && !!n.runId);
    return need?.runId ? { ...need, runId: need.runId } : null;
}

function titleOf(need: CoworkNeed, t: TranslateFn): string {
    const [key, en] = RUN_PROBLEMS[need.kind] ?? ['cowork_home.fix.failed', 'The last run failed.'];
    return t(key, en);
}

export function FailedRunCard({ scheduleId }: { scheduleId: string }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const need = failedRunNeed(useNeedsYou().data, scheduleId);
    const aside = useResolveReview(scheduleId, need?.runId ?? '', {
        onSuccess: () => toast(t('cowork_task.fix.aside_done', 'Fine, I put it aside.'), 'success'),
        onError: (error) => toast(describeError(error).message, 'error'),
    });
    if (!need) return null;
    return (
        <Card testID="cowork-failed-run" style={styles.card}>
            <Text variant="label">{titleOf(need, t)}</Text>
            {need.reason ? (
                <Text variant="body" tone="secondary">
                    {need.reason}
                </Text>
            ) : null}
            <Button
                label={t('cowork_task.fix.put_aside', 'Put this aside')}
                size="sm"
                variant="secondary"
                disabled={aside.isPending}
                loading={aside.isPending}
                onPress={() => aside.mutate({ action: 'dismiss' })}
                testID="cowork-failed-run-aside"
            />
        </Card>
    );
}
