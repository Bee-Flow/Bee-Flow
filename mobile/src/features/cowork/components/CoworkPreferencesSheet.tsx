/**
 * Cowork preferences, a sheet from the hub, only for the signed-in person: the morning e-mail with what needs them (off with a note while
 * this Bee Flow cannot send e-mail), and "Suggest an assignment when I repeat a question" (off unless switched on, and
 * disabled with a note while the organisation has turned it off). Each switch saves at once. The web's
 * panels/CoworkSettingsPanel.tsx.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Card, ErrorState, LoadingState, Section, Sheet, Text, ToggleRow, useToast } from '@/shared/ui';

import { useDailyMail, useHabits, useSetDailyMail, useSetHabits } from '../hooks/preferences';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        content: { gap: theme.spacing.xl },
    });

function useSaveError() {
    const t = useTranslation();
    const { toast } = useToast();
    return (error: Error) => toast(describeError(error).message || t('cowork_panels.failed', 'That did not save. Try again.'), 'error');
}

function MorningMail() {
    const t = useTranslation();
    const mail = useDailyMail();
    const save = useSetDailyMail({ onError: useSaveError() });
    if (mail.isError) return <ErrorState error={mail.error} onRetry={() => void mail.refetch()} />;
    const available = mail.data?.available ?? false;
    return (
        <Section title={t('cowork_panels.settings.morning_heading', 'E-mail')}>
            <Card padded={false}>
                <ToggleRow
                    label={t('cowork_panels.settings.morning_mail', 'E-mail me each morning what needs me')}
                    description={mail.data && !available ? t('cowork_panels.settings.digest_unavailable', 'This Bee Flow cannot send e-mail yet. Ask your administrator.') : undefined}
                    value={(save.isPending ? save.variables : mail.data?.enabled) ?? false}
                    onValueChange={(next) => save.mutate(next)}
                    disabled={!available || save.isPending}
                    testID="cowork-pref-mail"
                />
            </Card>
        </Section>
    );
}

function Suggestions() {
    const t = useTranslation();
    const habits = useHabits();
    const save = useSetHabits({ onError: useSaveError() });
    if (habits.isError) return <ErrorState error={habits.error} onRetry={() => void habits.refetch()} />;
    const allowed = habits.data?.allowed ?? false;
    return (
        <Section title={t('cowork_panels.settings.suggest_heading', 'Suggestions')}>
            <Card padded={false}>
                <ToggleRow
                    label={t('cowork_panels.settings.suggest', 'Suggest an assignment when I repeat a question')}
                    description={
                        !habits.data || allowed
                            ? t('cowork_panels.settings.notice_sub', 'Off unless you turn it on. In chat you then get the offer to let it run as an assignment.')
                            : t('cowork_panels.settings.notice_forbidden', 'Your organisation has turned this off.')
                    }
                    value={allowed && ((save.isPending ? save.variables : habits.data?.on) ?? false)}
                    onValueChange={(next) => save.mutate(next)}
                    disabled={!allowed || save.isPending}
                    testID="cowork-pref-habits"
                />
            </Card>
        </Section>
    );
}

function Preferences() {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const mail = useDailyMail();
    const habits = useHabits();
    if (mail.isLoading || habits.isLoading) return <LoadingState />;
    return (
        <View style={styles.content}>
            <Text variant="caption" tone="tertiary">
                {t('cowork_panels.settings.meta', 'Only for you.')}
            </Text>
            <MorningMail />
            <Suggestions />
        </View>
    );
}

export function CoworkPreferencesSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
    const t = useTranslation();
    return (
        <Sheet visible={visible} onClose={onClose} title={t('cowork_panels.settings.prefs_title', 'Cowork preferences')}>
            {visible ? <Preferences /> : null}
        </Sheet>
    );
}
