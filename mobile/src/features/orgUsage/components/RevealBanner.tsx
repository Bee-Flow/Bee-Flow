/**
 * The privacy state of a list of people (the web's PeopleBanner and
 * QualityRevealBanner): names hidden with the one-tap reveal, names shown with
 * what the audit log recorded and the way back, or the reveal refused because
 * the audit log could not record it. The tap is screen-local and resets on
 * leaving, so one tap is one access-audit row.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Banner, Button, Group, Text } from '@/shared/ui';

export interface RevealCopy {
    hiddenTitle: string;
    hiddenDetail: string;
    revealLabel: string;
    revealingLabel: string;
    shownTitle: string;
    shownDetail: string;
    hideLabel: string;
    failedTitle: string;
    failedMessage: string;
    backLabel: string;
}

export interface RevealBannerProps {
    /** The admin asked for names. */
    revealed: boolean;
    /** The server answered with names. */
    shown: boolean;
    /** The reveal was refused because the access audit log could not record it. */
    auditFailed: boolean;
    loading: boolean;
    copy: RevealCopy;
    onReveal: () => void;
    onHide: () => void;
}

export function RevealBanner({ revealed, shown, auditFailed, loading, copy, onReveal, onHide }: RevealBannerProps) {
    const styles = useThemedStyles(makeStyles);
    if (auditFailed) {
        return (
            <View style={styles.box}>
                <Banner tone="error">
                    <Text variant="body" weight="semibold">{copy.failedTitle}</Text>
                    <Text variant="caption">{copy.failedMessage}</Text>
                </Banner>
                <Button label={copy.backLabel} variant="secondary" onPress={onHide} testID="reveal-back" />
            </View>
        );
    }
    const isShown = revealed && shown;
    return (
        <Group>
            <View style={styles.inner} testID={isShown ? 'names-shown' : 'names-hidden'}>
                <Text variant="body" weight="semibold">{isShown ? copy.shownTitle : copy.hiddenTitle}</Text>
                <Text variant="caption" tone="tertiary">{isShown ? copy.shownDetail : copy.hiddenDetail}</Text>
                <Button
                    label={isShown ? copy.hideLabel : revealed && loading ? copy.revealingLabel : copy.revealLabel}
                    variant="secondary"
                    disabled={revealed && !isShown && loading}
                    onPress={isShown ? onHide : onReveal}
                    testID={isShown ? 'reveal-hide' : 'reveal-show'}
                />
            </View>
        </Group>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        box: { gap: theme.spacing.sm, paddingHorizontal: theme.spacing.lg },
        inner: { gap: theme.spacing.xs, padding: theme.spacing.lg },
    });
