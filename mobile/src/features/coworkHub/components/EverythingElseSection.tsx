/** Where everything lives: the four Automate destinations, starting from a template, and Cowork's own preferences, as rows. */

import { useRouter } from 'expo-router';
import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { CoworkPreferencesSheet, TemplatesSheet } from '@/features/cowork';
import { openRoute } from '@/shared/navigation';
import { Card, Divider, Icon, Section, SettingRow, type IconName } from '@/shared/ui';

export function EverythingElseSection({
    automationCount,
    taskCount,
}: {
    /** Undefined until the list has loaded, so no count is guessed. */
    automationCount: number | undefined;
    taskCount: number | undefined;
}) {
    const t = useTranslation();
    const theme = useTheme();
    const router = useRouter();
    const [preferences, setPreferences] = useState(false);
    const [templates, setTemplates] = useState(false);
    const icon = (name: IconName) => (
        <Icon name={name} size={18} color={theme.colors.textMuted} />
    );
    return (
        <Section title={t('mobile.cowork_hub.everything_else', 'Everything else')}>
            <Card padded={false}>
                <SettingRow
                    label={t('automations.title', 'Automations')}
                    value={automationCount === undefined ? undefined : String(automationCount)}
                    icon={icon('Zap')}
                    onPress={() => router.push('/automations')}
                />
                <Divider inset={theme.spacing.lg} />
                <SettingRow
                    label={t('mobile.cowork_hub.tasks_and_reminders', 'Tasks and reminders')}
                    value={taskCount === undefined ? undefined : String(taskCount)}
                    icon={icon('SquareCheckBig')}
                    onPress={() => router.push('/tasks')}
                />
                <Divider inset={theme.spacing.lg} />
                <SettingRow label={t('sidebar.projects', 'Projects')} icon={icon('Folder')} onPress={() => router.push('/projects')} />
                <Divider inset={theme.spacing.lg} />
                <SettingRow label={t('sidebar.apps', 'Apps')} icon={icon('PanelsTopLeft')} onPress={() => openRoute(router, '/apps')} />
                <Divider inset={theme.spacing.lg} />
                <SettingRow
                    label={t('cowork_templates.open', 'Start from a template')}
                    icon={icon('LayoutTemplate')}
                    onPress={() => setTemplates(true)}
                    testID="cowork-templates"
                />
                <Divider inset={theme.spacing.lg} />
                <SettingRow
                    label={t('cowork_panels.settings.prefs_title', 'Cowork preferences')}
                    icon={icon('Settings')}
                    onPress={() => setPreferences(true)}
                    testID="cowork-preferences"
                />
            </Card>
            <CoworkPreferencesSheet visible={preferences} onClose={() => setPreferences(false)} />
            <TemplatesSheet visible={templates} onClose={() => setTemplates(false)} />
        </Section>
    );
}
