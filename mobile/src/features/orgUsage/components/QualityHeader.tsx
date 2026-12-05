/** What sits above both Quality lists: the two cards, the view pills and the name-reveal banner. */

import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';

import { ApprovalCard, TerminationsCard } from './QualityHero';
import { RevealBanner } from './RevealBanner';
import { qualityRevealCopy, scopeLabel } from './revealCopy';
import { SubTabs } from './SubTabs';
import type { FeedbackReport, TerminationsReport } from '../api/endpoints';
import { largeInputCount } from '../model/quality';
import type { RangePreset } from '../model/range';
import type { QualitySub } from '../model/tabs';

const NO_SUMMARY = { total: 0, up: 0, down: 0, withComments: 0 };

export interface QualityHeaderProps {
    range: RangePreset;
    sub: QualitySub;
    onSub: (next: QualitySub) => void;
    feedback: FeedbackReport | undefined;
    terminations: TerminationsReport | undefined;
    totalCalls: number | null;
    showTokens: boolean;
    reveal: boolean;
    onReveal: (next: boolean) => void;
    /** The list on screen: its reveal state, load state and when its answer arrived. */
    shown: { revealed: boolean; auditFailed: boolean; fetching: boolean; updatedAt: number };
}

export function QualityHeader(props: QualityHeaderProps) {
    const t = useTranslation();
    const { range, sub, feedback, terminations, reveal, shown } = props;
    const description =
        sub === 'feedback'
            ? t('org.quality_desc_feedback', 'Feedback: what people said about an answer. Messages are only shown when the person shared the conversation.')
            : t('org.quality_desc_terminations', 'Terminations: tasks that ended early, by agent and over time. Messages are never logged.');
    return (
        <View>
            <ApprovalCard summary={feedback?.summary ?? NO_SUMMARY} totalCalls={props.totalCalls} />
            <TerminationsCard
                summary={terminations?.summary ?? null}
                largeInput={largeInputCount(terminations?.rows ?? [], props.showTokens)}
                totalCalls={props.totalCalls}
            />
            <SubTabs
                value={sub}
                onChange={props.onSub}
                label={t('org.quality_views', 'Quality views')}
                testID="quality-sub"
                description={description}
                options={[
                    { value: 'feedback', label: t('usage.quality_sub_feedback', 'Feedback') },
                    { value: 'terminations', label: t('usage.quality_sub_terminations', 'Terminations') },
                ]}
            />
            <RevealBanner
                revealed={reveal}
                shown={shown.revealed}
                auditFailed={reveal && shown.auditFailed}
                loading={shown.fetching}
                copy={qualityRevealCopy(t, reveal && shown.revealed ? shown.updatedAt : null, scopeLabel(range, t))}
                onReveal={() => props.onReveal(true)}
                onHide={() => props.onReveal(false)}
            />
        </View>
    );
}
