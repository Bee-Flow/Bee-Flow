/**
 * One app screen, runnable: its blocks, or — when the phone can draw none of
 * them — what it is built from, plus the version it runs.
 */

import React from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { EmptyState, Text } from '@/shared/ui';

import { AppRunner } from './AppRunner';
import type { AppPlan } from '../model/appDefinition';
import type { StudioAppRuntime } from '../model/types';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        content: { paddingHorizontal: theme.spacing.lg, paddingBottom: theme.spacing.xxxl, gap: theme.spacing.lg },
        version: { paddingTop: theme.spacing.sm },
    });

export function AppBody({
    app,
    plan,
    refreshing,
    onRefresh,
}: {
    app: StudioAppRuntime;
    plan: AppPlan;
    refreshing: boolean;
    onRefresh: () => void;
}) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    return (
        <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={
                <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefresh}
                    tintColor={theme.colors.accentPrimary}
                    colors={[theme.colors.accentPrimary]}
                />
            }
        >
            {plan.webOnly ? (
                <EmptyState
                    icon="Monitor"
                    title={t('mobile.apps.open_on_web', 'Open on the web')}
                    message={t('mobile.apps.code_screen_web_only', 'This screen is made for the web. Open the app in a browser to use it.')}
                />
            ) : plan.blocks.length === 0 ? (
                <EmptyState
                    icon="Monitor"
                    title={t('mobile.apps.nothing_to_fill', 'Nothing to fill in here')}
                    message={
                        plan.unsupported.length > 0
                            ? t(
                                  'mobile.apps.unsupported_parts',
                                  'This screen is built from {parts} — parts the phone cannot draw. Open the app in a browser to use it.',
                                  { parts: plan.unsupported.join(', ') },
                              )
                            : t('mobile.apps.no_form_or_button', 'This screen has no form or button on it.')
                    }
                />
            ) : (
                <AppRunner appId={app.id} draft={app.draft === true} plan={plan} />
            )}

            {app.appVersion !== null ? (
                <View style={styles.version}>
                    <Text variant="label" tone="tertiary">
                        {`Published version ${app.appVersion}${app.draft ? ' · draft preview' : ''}`}
                    </Text>
                </View>
            ) : null}
        </ScrollView>
    );
}
