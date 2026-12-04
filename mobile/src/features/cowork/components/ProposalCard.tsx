/**
 * One proposal for a task's steps, as its owner decides it: why it is offered, every step once it is approved, what
 * changes (a changed text line by line), what it may newly do, and how it did on the past runs. The web's
 * CoworkProposalDetails.tsx with the decision of task/ProposalReview.tsx and CoworkTaskOffer.tsx.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Button, Card, Text } from '@/shared/ui';

import { askedByOwner, changeWord, repairLine, replayLine, textLines, type CoworkProposal, type ProposalChange } from '../model/proposals';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        card: { gap: theme.spacing.md },
        group: { gap: theme.spacing.xs },
        actions: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
        gone: { textDecorationLine: 'line-through' },
    });

function headingOf(p: CoworkProposal, t: TranslateFn): { title: string; line: string | null } {
    if (askedByOwner(p)) return { title: t('cowork_task.orb.review', 'Apply this tested change?'), line: null };
    if (p.kind === 'fixed_step') {
        const full = p.replay ? p.replay.same + p.replay.differs + p.replay.partial : 0;
        return {
            title: t('cowork_task.offer.noai_heading', 'One step can run without AI'),
            line: t('cowork_task.offer.noai_line', "'{step}' gave the same result in {same} of {full} replays. Without AI it is faster and costs nothing. You can undo this.", {
                step: p.stepTitle ?? '',
                same: p.replay?.same ?? 0,
                full,
            }),
        };
    }
    return { title: t('cowork_task.moment.repair', 'I worked out a fix. Nothing changes until you approve it.'), line: repairLine(p, t) };
}

function ChangeLines({ change }: { change: ProposalChange }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.group}>
            <Text variant="caption" tone="secondary">{`${changeWord(change.change, t)} · ${change.title}`}</Text>
            {change.text.flatMap((text) => textLines(text)).map((l, i) => (
                <Text
                    key={`${i}-${l.mark}`}
                    variant="caption"
                    tone={l.mark === 'new' ? 'success' : l.mark === 'gone' ? 'error' : 'tertiary'}
                    style={l.mark === 'gone' ? styles.gone : undefined}
                >
                    {`${l.mark === 'new' ? '+' : l.mark === 'gone' ? '−' : ' '} ${l.line}`}
                </Text>
            ))}
        </View>
    );
}

function Details({ p }: { p: CoworkProposal }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const changeOf = new Map(p.changes.map((c) => [c.id, c.change]));
    return (
        <>
            {p.steps.length > 0 ? (
                <View style={styles.group} testID="cowork-proposal-steps">
                    <Text variant="label">{t('cowork_proposals.steps_heading', 'The steps once you approve')}</Text>
                    {p.steps.map((step, i) => {
                        const change = changeOf.get(step.id);
                        const mark = change && change !== 'removed' ? ` · ${changeWord(change, t)}` : '';
                        return <Text key={step.id} variant="caption" tone="secondary">{`${i + 1}. ${step.title}${mark}`}</Text>;
                    })}
                </View>
            ) : null}
            {p.changes.length > 0 ? (
                <View style={styles.group}>
                    <Text variant="label">{t('cowork_proposals.changes_heading', 'What changes')}</Text>
                    {p.changes.map((c) => <ChangeLines key={c.id} change={c} />)}
                </View>
            ) : null}
            <View style={styles.group}>
                <Text variant="label">{t('cowork_proposals.widens.heading', 'What it may newly do')}</Text>
                {p.widens.length === 0 ? (
                    <Text variant="caption" tone="secondary">{t('cowork_proposals.widens.none', 'Nothing it could not do before.')}</Text>
                ) : (
                    p.widens.map((w) => <Text key={w} variant="caption" tone="warning">{w}</Text>)
                )}
            </View>
            <View style={styles.group}>
                <Text variant="label">{t('cowork_proposals.replay.heading', 'On the past runs')}</Text>
                <Text variant="caption" tone="secondary">{replayLine(p.replay, t, askedByOwner(p))}</Text>
            </View>
        </>
    );
}

export function ProposalCard({ proposal, busy, onApprove, onDismiss }: { proposal: CoworkProposal; busy: boolean; onApprove: () => void; onDismiss: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { title, line } = headingOf(proposal, t);
    const approveLabel = proposal.kind === 'fixed_step' ? t('cowork_task.offer.noai_accept', 'Run it without AI') : t('cowork_task.tested.approve', 'Approve');
    const dismissLabel = askedByOwner(proposal) ? t('cowork_task.edit.discard', 'Discard proposal') : t('cowork_task.not_now', 'Not now');
    return (
        <Card testID={`cowork-proposal-${proposal.id}`} style={styles.card}>
            <Text variant="label">{title}</Text>
            {line ? <Text variant="body" tone="secondary">{line}</Text> : null}
            {proposal.kind === 'repair' ? <Details p={proposal} /> : null}
            <View style={styles.actions}>
                <Button label={approveLabel} size="sm" disabled={busy} onPress={onApprove} testID="cowork-proposal-approve" />
                <Button label={dismissLabel} size="sm" variant="ghost" disabled={busy} onPress={onDismiss} testID="cowork-proposal-dismiss" />
            </View>
        </Card>
    );
}
