/** Read a brief, let the owner correct it, then report whether the assignment can run or still needs approval. */

import React, { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Icon, Text, useToast } from '@/shared/ui';

import { ConfirmCoworkSheet } from './ConfirmCoworkSheet';
import { useComposeCowork, useCreateSchedule } from '../hooks/mutations';
import type { Proposal } from '../model/proposal';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { paddingHorizontal: theme.spacing.md, paddingTop: theme.spacing.sm },
        // The same card grammar as the chat composer, minus the controls this
        // surface has no use for.
        card: {
            backgroundColor: theme.colors.bgCard,
            borderRadius: theme.radii.xl,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.borderSubtle,
            padding: theme.spacing.md,
            gap: theme.spacing.sm,
        },
        input: {
            ...theme.type.body,
            color: theme.colors.textPrimary,
            paddingTop: theme.spacing.xs,
            paddingBottom: theme.spacing.sm,
            maxHeight: theme.type.body.lineHeight * 5,
        },
        footer: { flexDirection: 'row', alignItems: 'center' },
        hint: { flex: 1 },
        send: {
            width: 40,
            height: 40,
            borderRadius: theme.radii.pill,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: theme.colors.bgTertiary,
        },
        sendReady: { backgroundColor: theme.colors.accentFill },
    });

export function ComposeCowork({ initialBrief = '' }: { /** A sentence to start from, handed over by a chat's offer. */ initialBrief?: string }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const [brief, setBrief] = useState(initialBrief);
    const [proposal, setProposal] = useState<Proposal | null>(null);

    const compose = useComposeCowork(setProposal);
    const create = useCreateSchedule((started) => {
        setProposal(null);
        setBrief('');
        if (started === 'testing') return toast(t('cowork_guide.testing', 'Bee is preparing a test. Review the steps in the assignment before it can run.'));
        if (started === 'held') return toast(t('cowork_guide.held', 'Saved. Open the assignment to check the test and try again if needed.'));
        if (started === 'unknown') return toast(t('cowork_guide.unknown', 'Check your assignments before trying again. Bee could not confirm the status.'));
        toast(t('mobile.cowork.scheduled_toast', 'Scheduled. It runs whether the app is open or not.'));
    });

    const editable = !compose.isPending && !create.isPending;
    const canSend = brief.trim().length > 0 && editable;

    return (
        <View style={styles.root}>
            <View style={styles.card}>
                <TextInput
                    value={brief}
                    editable={editable}
                    onChangeText={setBrief}
                    placeholder={t('cowork.composer.placeholder', 'Describe the work — Bee Flow runs it and reports back')}
                    placeholderTextColor={theme.colors.textMuted}
                    multiline
                    accessibilityLabel={t('mobile.cowork.brief_label', 'Describe the work to delegate')}
                    underlineColorAndroid="transparent"
                    style={styles.input}
                />
                <View style={styles.footer}>
                    <Text variant="label" tone="tertiary" style={styles.hint}>
                        {t('mobile.cowork.brief_hint', 'Now, later, or every week — say it in the sentence.')}
                    </Text>
                    <Pressable
                        onPress={() => compose.mutate(brief.trim())}
                        disabled={!canSend}
                        accessibilityRole="button"
                        accessibilityLabel={t('mobile.cowork.compose_label', 'Work out the schedule')}
                        style={[styles.send, canSend ? styles.sendReady : null]}
                    >
                        <Icon
                            name={compose.isPending ? 'Loader' : 'ArrowUp'}
                            size={20}
                            color={canSend ? theme.colors.accentFillFg : theme.colors.textMuted}
                        />
                    </Pressable>
                </View>
            </View>

            <ConfirmCoworkSheet
                proposal={proposal}
                error={create.isError ? create.error : null}
                creating={create.isPending}
                onCreate={(p, setup) => create.mutate({ proposal: p, setup })}
                onDismiss={() => { create.reset(); setProposal(null); }}
            />
        </View>
    );
}
