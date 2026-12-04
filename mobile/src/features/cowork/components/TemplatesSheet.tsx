/**
 * "Start from a template": the templates of the caller's organisation, each with its brief, and "Add to my cowork",
 * which starts a new task of theirs from it, paused and with its plan not approved, so it runs nothing. The new task's
 * screen opens. The web's CoworkTemplates panel, without package files.
 */

import { useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Button, Card, ErrorState, LoadingState, Sheet, Text, useToast } from '@/shared/ui';

import type { CoworkTemplate } from '../api/templates';
import { useStartFromTemplate, useTemplates } from '../hooks/templates';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.md },
        card: { gap: theme.spacing.xs },
    });

function TemplateCard({ template, busy, onAdd }: { template: CoworkTemplate; busy: boolean; onAdd: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <Card style={styles.card} testID={`cowork-template-${template.id}`}>
            <Text variant="label">{template.title}</Text>
            <Text variant="caption" tone="secondary" numberOfLines={4}>
                {template.brief}
            </Text>
            {!template.hasPlan ? (
                <Text variant="caption" tone="tertiary">
                    {t('cowork_templates.no_plan', 'No plan: it runs as a brief, with the apps you give it.')}
                </Text>
            ) : null}
            <Button label={t('cowork_templates.add', 'Add to my cowork')} size="sm" variant="secondary" disabled={busy} onPress={onAdd} testID={`cowork-template-add-${template.id}`} />
        </Card>
    );
}

function TemplateList({ onClose }: { onClose: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const router = useRouter();
    const { toast } = useToast();
    const list = useTemplates(true);
    const start = useStartFromTemplate(
        (itemId) => {
            onClose();
            router.push(`/cowork/${encodeURIComponent(itemId)}`);
        },
        { onError: (error) => toast(describeError(error).message, 'error') },
    );
    if (list.isLoading) return <LoadingState />;
    if (list.isError) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
    const templates = list.data ?? [];
    return (
        <View style={styles.root}>
            {templates.length === 0 ? (
                <Text variant="body" tone="secondary">
                    {t('cowork_templates.empty', 'Your organisation has no templates yet. Save one from the settings of a cowork.')}
                </Text>
            ) : (
                <Text variant="caption" tone="tertiary">
                    {t('cowork_templates.adds_paused', 'Adding it runs nothing: it starts paused, and you approve its plan after a try-out.')}
                </Text>
            )}
            {templates.map((template) => (
                <TemplateCard
                    key={template.id}
                    template={template}
                    busy={start.isPending}
                    onAdd={() => start.mutate(template.id)}
                />
            ))}
        </View>
    );
}

export function TemplatesSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
    const t = useTranslation();
    return (
        <Sheet visible={visible} onClose={onClose} title={t('cowork_templates.heading', 'Templates from your organisation')}>
            {visible ? <TemplateList onClose={onClose} /> : null}
        </Sheet>
    );
}
