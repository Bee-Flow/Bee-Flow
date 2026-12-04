/**
 * The confirm sheet — the moment of consent. Everything on it is what WILL
 * happen, not what was asked: the AI's title, the AI's instruction, the
 * schedule as a sentence, and who it sends to (with "show me each message
 * first"). One button creates, with that as its set-up (model/setup.ts);
 * closing the sheet creates nothing.
 */

import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useCan } from '@/core/access';
import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Banner, Button, Icon, Sheet, Text } from '@/shared/ui';

import { ConfirmSendsTo } from './ConfirmSendsTo';
import type { Proposal } from '../model/proposal';
import { repeatLabel } from '../model/schedule';
import { setupFor, type CoworkSetup } from '../model/setup';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        body: { gap: theme.spacing.lg },
        heading: { gap: theme.spacing.xs },
        when: { flexDirection: 'row', alignItems: 'center', gap: 6 },
        quote: { borderLeftWidth: 2, borderLeftColor: theme.colors.borderSubtle, paddingLeft: theme.spacing.md },
        actions: { gap: theme.spacing.sm },
    });

function ProposalBody({
    proposal,
    error,
    creating,
    onCreate,
    onDismiss,
}: {
    proposal: Proposal;
    error: Error | null;
    creating: boolean;
    onCreate: (setup: CoworkSetup) => void;
    onDismiss: () => void;
}) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    // Fixed steps are set up only where the organisation has them (the web's useMayHaveSteps).
    const steps = useCan('automations');
    const [recipients, setRecipients] = useState(proposal.recipients);
    const [showFirst, setShowFirst] = useState(true);
    return (
        <View style={styles.body}>
            <View style={styles.heading}>
                <Text variant="subheading" weight="semibold">
                    {proposal.title}
                </Text>
                <View style={styles.when}>
                    <Icon name="Clock" size={14} color={theme.colors.accentText} />
                    <Text variant="caption" tone="secondary">
                        {proposal.scheduleSentence}
                    </Text>
                </View>
            </View>

            <View style={styles.quote}>
                <Text variant="caption" tone="tertiary" numberOfLines={6}>
                    {proposal.prompt}
                </Text>
            </View>

            <ConfirmSendsTo recipients={recipients} steps={steps} showFirst={showFirst} onRecipients={setRecipients} onShowFirst={setShowFirst} />

            {error ? <Banner tone="error">{describeError(error).message}</Banner> : null}

            <View style={styles.actions}>
                <Button
                    label={
                        proposal.repeat
                            ? t('mobile.cowork.schedule_it_repeat', 'Schedule it — {repeat}', {
                                  repeat: repeatLabel(proposal.repeat).toLowerCase(),
                              })
                            : t('mobile.cowork.schedule_it', 'Schedule it')
                    }
                    onPress={() => onCreate(setupFor(recipients, steps, showFirst))}
                    loading={creating}
                    testID="cowork-confirm-start"
                />
                <Button label={t('shield_data.act_not_this', 'Not this')} variant="ghost" onPress={onDismiss} />
            </View>
        </View>
    );
}

export function ConfirmCoworkSheet({
    proposal,
    error,
    creating,
    onCreate,
    onDismiss,
}: {
    proposal: Proposal | null;
    error: Error | null;
    creating: boolean;
    onCreate: (proposal: Proposal, setup: CoworkSetup) => void;
    onDismiss: () => void;
}) {
    const t = useTranslation();
    return (
        <Sheet visible={Boolean(proposal)} onClose={onDismiss} title={t('mobile.cowork.schedule_this', 'Schedule this?')}>
            {proposal ? (
                <ProposalBody
                    proposal={proposal}
                    error={error}
                    creating={creating}
                    onCreate={(setup) => onCreate(proposal, setup)}
                    onDismiss={onDismiss}
                />
            ) : null}
        </Sheet>
    );
}
