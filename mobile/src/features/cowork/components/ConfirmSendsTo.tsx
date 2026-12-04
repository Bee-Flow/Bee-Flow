/**
 * "Sends to" on the confirmation of a new task: Me and the addresses the sentence asked for, each with its Remove, and once
 * it sends to someone else, "Show me each message first" (only with fixed steps; without them the sheet says Bee sends
 * by itself). Then what happens after Start. The web's SendsToRow of CoworkConfirmRows.tsx and the hint of
 * CoworkConfirmCard.tsx.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Button, Text, ToggleRow } from '@/shared/ui';

import type { Recipients } from '../model/setup';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.sm },
        row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing.xs },
    });

export function ConfirmSendsTo({
    recipients,
    steps,
    showFirst,
    onRecipients,
    onShowFirst,
}: {
    recipients: Recipients;
    steps: boolean;
    showFirst: boolean;
    onRecipients: (next: Recipients) => void;
    onShowFirst: (next: boolean) => void;
}) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const me = t('cowork_home.confirm.me', 'Me');
    const nobody = !recipients.me && recipients.others.length === 0;
    const others = recipients.others.length > 0;
    return (
        <View style={styles.root} testID="cowork-confirm-sends">
            <Text variant="label" tone="tertiary">
                {t('cowork_home.confirm.sends_to', 'Sends to')}
            </Text>
            {nobody ? (
                <Text variant="caption" tone="secondary">
                    {t('cowork_home.confirm.sends_nobody', 'Nobody. The result stays in the assignment.')}
                </Text>
            ) : null}
            <View style={styles.row}>
                {recipients.me ? (
                    <Button label={t('cowork_home.confirm.remove', 'Remove {name}', { name: me })} size="sm" variant="secondary" iconName="X" onPress={() => onRecipients({ ...recipients, me: false })} />
                ) : (
                    <Button label={t('cowork_home.confirm.add_me', 'Add me')} size="sm" variant="ghost" onPress={() => onRecipients({ ...recipients, me: true })} />
                )}
                {recipients.others.map((address) => (
                    <Button
                        key={address}
                        label={t('cowork_home.confirm.remove', 'Remove {name}', { name: address })}
                        size="sm"
                        variant="secondary"
                        iconName="X"
                        onPress={() => onRecipients({ ...recipients, others: recipients.others.filter((o) => o !== address) })}
                    />
                ))}
            </View>
            {others && steps ? (
                <ToggleRow
                    label={t('cowork_home.confirm.show_first', 'Show me each message first')}
                    description={
                        showFirst
                            ? t('cowork_home.confirm.show_first_on', 'Nothing goes to someone else before you have seen it, under Needs you.')
                            : t('cowork_home.confirm.show_first_off', 'Cowork still shows you each message at first. After 10 runs you let through, you can choose “Don’t ask” in the assignment.')
                    }
                    value={showFirst}
                    onValueChange={onShowFirst}
                    gutter={false}
                    testID="cowork-confirm-show-first"
                />
            ) : null}
            {others && !steps ? (
                <Text variant="caption" tone="secondary">
                    {t('cowork_home.confirm.sends_ai', 'Bee sends what it writes by itself. Showing you each message first needs fixed steps, which your organisation does not have.')}
                </Text>
            ) : null}
            <Text variant="caption" tone="tertiary">
                {steps
                    ? t('cowork_home.confirm.after_set_up', 'Cowork sets up the steps and tests them once. Nothing is sent during the test, and it runs for real only after you approve the steps.')
                    : t('cowork_home.confirm.after_start_ai', 'Your organisation has no fixed steps, so Bee works this assignment out on every run.')}
            </Text>
        </View>
    );
}
