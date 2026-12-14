/**
 * The confirm sheet — the moment of consent. Everything on it is what WILL
 * happen, not what was asked: the AI's title, the AI's instruction, the
 * schedule as a sentence, and who it sends to (with "show me each message
 * first"). One button creates, with that as its set-up (model/setup.ts);
 * closing the sheet creates nothing.
 */

import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { can, useAccess } from '@/core/access';
import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Banner, Button, Icon, Sheet, Text, ToggleRow } from '@/shared/ui';

import { ConfirmSendsTo } from './ConfirmSendsTo';
import type { Proposal } from '../model/proposal';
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
    const access = useAccess();
    const steps = can(access, 'automations');
    const canAsk = steps && can(access, 'approvals');
    const ready = access.entitlementsState === 'ready';
    const [recipients, setRecipients] = useState(proposal.recipients);
    const [showFirst, setShowFirst] = useState(true);
    const [automatic, setAutomatic] = useState(false);
    const needsConsent = !canAsk && recipients.others.length > 0;
    const blocked = !ready || (needsConsent && !automatic);
    if (proposal.correction) return (
        <View style={styles.body}>
            <Banner tone="warning">{proposal.correction}</Banner>
            <Button label={t('cowork_home_flow.readback.reword', 'Change my request')} onPress={onDismiss} />
        </View>
    );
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
                <Text variant="caption" tone="secondary">
                    {proposal.prompt}
                </Text>
            </View>

            {ready ? <ConfirmSendsTo recipients={recipients} steps={steps} canAsk={canAsk} showFirst={showFirst}
                onRecipients={(next) => { setAutomatic(false); setRecipients(next); }} onShowFirst={setShowFirst} />
                : <Banner tone="warning">{t('cowork_guide.unavailable', 'Bee could not check whether you can test this assignment or approve messages. Try again before starting.')}</Banner>}
            {ready && needsConsent ? <ToggleRow
                label={t('cowork_guide.allow_send', 'Allow Bee to send to {who} without asking me each time', { who: recipients.others.join(', ') })}
                description={steps
                    ? t('cowork_guide.plan_only', 'You can review the steps once after the test. This workspace has no approval for individual messages.')
                    : t('cowork_guide.send_live', 'Messages can go out as soon as the assignment runs. Remove the recipients to keep the result here.')}
                value={automatic} onValueChange={setAutomatic} gutter={false} testID="cowork-confirm-automatic"
            /> : null}

            {error ? <Banner tone="error">{describeError(error).message}</Banner> : null}

            <View style={styles.actions}>
                <Button
                    label={steps ? t('cowork_home.confirm.set_up', 'Set up and test')
                        : proposal.payload?.startNow ? t('cowork_guide.run_now', 'Run now') : t('assignments.turn_on', 'Turn on')}
                    onPress={() => { if (!blocked && !creating) onCreate(setupFor(recipients, steps, canAsk && showFirst)); }}
                    disabled={blocked}
                    loading={creating}
                    testID="cowork-confirm-start"
                />
                <Button label={t('shield_data.act_not_this', 'Not this')} variant="ghost" disabled={creating} onPress={onDismiss} />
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
        <Sheet visible={Boolean(proposal)} onClose={() => { if (!creating) onDismiss(); }} title={t('mobile.cowork.schedule_this', 'Schedule this?')}>
            {proposal ? (
                <ProposalBody
                    key={JSON.stringify([proposal.payload, proposal.recipients])}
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
