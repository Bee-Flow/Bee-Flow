/**
 * The Quality tab (the web's QualityTab): the approval of rated answers and
 * the tasks that ended early as two cards, then the Feedback and Terminations
 * lists. People are pseudonyms until the admin reveals them; a reveal is one
 * audited request for the list on screen and ends when the screen is left.
 */

import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { useUserRefresh } from '@/shared/patterns';
import { Button, ErrorState, ListSkeleton } from '@/shared/ui';

import { FeedbackPane } from './FeedbackPane';
import type { TabProps } from './OverviewPane';
import { QualityHeader } from './QualityHeader';
import { TerminationsPane } from './TerminationsPane';
import { useOrgFeedback, useOrgTerminations } from '../hooks/queries';
import { QUALITY_SUBS, seedSub, type QualitySub } from '../model/tabs';

/**
 * A read that failed. A revealed read is never retried from here (each request
 * is an audited reveal): the way out is back to the pseudonymous list.
 */
function QualityError({ error, revealed, onRetry, onBack }: { error: unknown; revealed: boolean; onRetry: () => void; onBack: () => void }) {
    const t = useTranslation();
    return (
        <>
            <ErrorState error={error} onRetry={revealed ? undefined : onRetry} />
            {revealed ? (
                <Button label={t('org.quality_people_back', 'Back to pseudonyms')} variant="secondary" onPress={onBack} testID="reveal-back" />
            ) : null}
        </>
    );
}

export function QualityPane({ range, facts, initialSub }: TabProps & { initialSub?: string }) {
    const [sub, setSub] = useState<QualitySub>(() => seedSub(QUALITY_SUBS, initialSub, 'feedback'));
    const [reveal, setReveal] = useState(false);
    // Only the list on screen asks for names, so one tap is one access-audit row.
    const feedback = useOrgFeedback(range, reveal && sub === 'feedback', true);
    const terminations = useOrgTerminations(range, reveal && sub === 'terminations', true);
    const query = sub === 'feedback' ? feedback : terminations;
    const refresh = useUserRefresh(() => Promise.all([feedback.refetch(), terminations.refetch()]));
    if (!query.data) {
        return query.isLoading ? (
            <ListSkeleton rows={5} />
        ) : (
            <QualityError error={query.error} revealed={reveal} onRetry={() => void query.refetch()} onBack={() => setReveal(false)} />
        );
    }
    const header = (
        <QualityHeader
            range={range}
            sub={sub}
            // A reveal belongs to the list it was asked on: the other list starts pseudonymous.
            onSub={(next) => {
                setReveal(false);
                setSub(next);
            }}
            feedback={feedback.data}
            terminations={terminations.data}
            totalCalls={facts.overview.data?.totals.calls ?? null}
            showTokens={facts.showTokens}
            reveal={reveal}
            onReveal={setReveal}
            shown={{ revealed: query.data.revealed, auditFailed: query.data.auditFailed, fetching: query.isFetching, updatedAt: query.dataUpdatedAt }}
        />
    );
    if (sub === 'feedback' && feedback.data) return <FeedbackPane report={feedback.data} header={header} refresh={refresh} />;
    if (sub === 'terminations' && terminations.data) {
        return <TerminationsPane report={terminations.data} showTokens={facts.showTokens} header={header} refresh={refresh} />;
    }
    return null;
}
