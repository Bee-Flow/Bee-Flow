/**
 * What an incognito chat says about itself for as long as it is on: that it
 * is incognito, what that means, and what it does NOT switch off. The last
 * line matters as much as the first: the organisation's compliance logs and
 * the usage counts still apply, and a privacy claim that leaves that out
 * promises more than the product keeps.
 */

import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Banner, Text } from '@/shared/ui';

const makeStyles = (theme: Theme) => ({
    body: { gap: theme.spacing.xs },
});

export function IncognitoBanner() {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <Banner tone="info" icon="Ghost">
            <View style={styles.body}>
                <Text variant="caption" weight="semibold">
                    {t('incognito.banner_title', 'Incognito chat')}
                </Text>
                <Text variant="caption">{t('incognito.banner_body', 'Not saved, no memory, and it ends when you leave this chat.')}</Text>
                <Text variant="caption" tone="tertiary">
                    {t('incognito.banner_compliance', "Your organisation's compliance logs (such as the knowledge base query log) and usage counts still apply.")}
                </Text>
            </View>
        </Banner>
    );
}
