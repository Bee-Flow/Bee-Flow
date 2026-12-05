/**
 * "Microsoft Teams in Meetings": the person's own settings for turning the
 * Teams meetings they organise into notes (web: settings/TeamsMeetingNotesSection).
 *
 * Shown only to someone who can use it: Meeting Notes available to the
 * account (the read is refused otherwise) and Microsoft 365 connected, or the
 * organisation importing their meetings itself. Connected without the Teams
 * permissions, or with an expired connection, the screen offers the reconnect
 * (in Integrations) instead of the switches. The organisation's settings,
 * where set, win per field. The whole document is sent back on save; the
 * connection facts are read-only and never go in it.
 */

import { useRouter } from 'expo-router';
import React from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { ChoiceGroup, useDraft, type Choice } from '@/features/org';
import { TRANSCRIPTION_LANGUAGES } from '@/features/recording';
import { useConfirmLeave, useUserRefresh } from '@/shared/patterns';
import { Banner, Button, ErrorState, Group, GroupedScroll, LoadingState, NoteRow, SaveBar, Screen, ScreenHeader, ToggleRow, useToast } from '@/shared/ui';

import { useSaveTeamsNotes } from '../hooks/mutations';
import { useTeamsNotesUser } from '../hooks/queries';
import type { TeamsNotesSettings, TeamsNotesUser } from '../model/types';

function languageChoices(current: string): Choice<string>[] {
    const choices: Choice<string>[] = TRANSCRIPTION_LANGUAGES.map((l) => ({ value: l.code, label: l.label }));
    if (!choices.some((c) => c.value === current)) choices.unshift({ value: current, label: current });
    return choices;
}

function Form({ user }: { user: TeamsNotesUser }) {
    const t = useTranslation();
    const { toast } = useToast();
    const router = useRouter();
    const save = useSaveTeamsNotes();
    const form = useDraft<TeamsNotesSettings>(user.settings);
    useConfirmLeave(form.dirty);
    const { connection } = user;
    const expired = !connection.microsoftConnected && connection.needsReauth;
    const needsReconnect = !user.orgImportActive && (expired || !connection.teamsScopesGranted);
    const d = form.draft ?? user.settings;
    const busy = save.isPending;

    const onSave = async () => {
        if (!form.draft) return;
        try {
            await save.mutateAsync(form.draft);
            form.reset();
            toast(t('settings.teams_notes_saved', 'Saved'), 'success');
        } catch (err) {
            toast(describeError(err).message, 'error');
        }
    };

    if (needsReconnect) {
        return (
            <Banner
                tone="warning"
                action={<Button label={t('meetings.teams_reauthorize', 'Reconnect Microsoft 365')} variant="ghost" size="sm" onPress={() => router.push('/integrations')} />}
            >
                {expired
                    ? t('settings.teams_notes_expired', 'Your Microsoft 365 connection has expired, so Meetings cannot import your Teams recordings. Reconnect to continue — your settings are kept.')
                    : t('settings.teams_notes_reconsent', 'Your Microsoft 365 account is connected, but Meetings needs extra Teams permissions to import your meeting recordings. Reconnect to grant them — your Outlook and OneDrive access is kept. Your Microsoft 365 admin may need to approve them.')}
            </Banner>
        );
    }

    return (
        <>
            {user.orgImportActive ? <NoteRow>{t('teams_setup.app_import.user_notice', 'Your organisation imports your Teams meetings itself.')}</NoteRow> : null}
            <Group>
                <ToggleRow
                    testID="teams-auto-import"
                    label={t('settings.teams_notes_auto_import', 'Auto-import my recorded Teams meetings')}
                    description={t('settings.teams_notes_auto_import_desc', 'When a Teams meeting you organised has a recording, create a Meeting Note automatically. Only meetings you organise can be imported.')}
                    value={d.autoImport}
                    disabled={busy}
                    onValueChange={(v) => form.set('autoImport', v)}
                />
                <ToggleRow
                    testID="teams-auto-record"
                    label={t('settings.teams_notes_auto_record', 'Also switch on Teams recording for meetings I organise')}
                    description={
                        connection.hasMeetingWriteScope
                            ? t('settings.teams_notes_auto_record_desc', 'When you turn recording on for a meeting, Bee Flow sets Teams to record it automatically. Teams shows everyone in the call that it is being recorded.')
                            : t('settings.teams_notes_auto_record_noscope', 'Needs the permission to change your Teams meetings — reconnect Microsoft 365 to grant it.')
                    }
                    value={d.autoRecordConfig}
                    disabled={busy || !connection.hasMeetingWriteScope}
                    onValueChange={(v) => form.set('autoRecordConfig', v)}
                />
            </Group>
            <ChoiceGroup
                title={t('teams_setup.source.label', 'Text source')}
                footer={t('teams_setup.source.hint', 'Bee Flow transcribes the Teams recording itself, or uses the transcript Teams made.')}
                choices={[
                    { value: 'recording', label: t('teams_setup.source.recording', 'Transcribe the recording') },
                    { value: 'transcript', label: t('teams_setup.source.transcript', 'Use the Teams transcript') },
                ]}
                value={d.source}
                onChange={(v) => form.set('source', v)}
                disabled={busy}
            />
            <ChoiceGroup
                title={t('settings.teams_notes_language', 'Default language')}
                footer={t('settings.teams_notes_language_desc', 'Language used when transcribing your Teams recordings.')}
                choices={languageChoices(d.language)}
                value={d.language}
                onChange={(v) => form.set('language', v)}
                disabled={busy}
            />
            <SaveBar dirty={form.dirty} saving={busy} onSave={() => void onSave()} onDiscard={form.reset} />
        </>
    );
}

export function TeamsNotesScreen() {
    const t = useTranslation();
    const query = useTeamsNotesUser();
    const refresh = useUserRefresh(() => query.refetch());
    const user = query.data;
    // Nothing to set for someone who has neither a connection nor an organisation import.
    const usable = user && (user.orgImportActive || user.connection.microsoftConnected || user.connection.needsReauth);

    let body: React.ReactNode;
    if (query.isLoading) body = <LoadingState />;
    else if (query.isError) body = <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
    else if (!usable) {
        body = (
            <NoteRow>
                {t('mobile.meetings.teams_not_connected', 'Connect Microsoft 365 in Integrations to import the Teams meetings you organise.')}
            </NoteRow>
        );
    } else body = <Form user={user} />;

    return (
        <Screen edges={['top', 'bottom']}>
            <ScreenHeader title={t('settings.teams_notes_title', 'Microsoft Teams in Meetings')} />
            <GroupedScroll refresh={{ refreshing: refresh.refreshing, onRefresh: refresh.onRefresh }}>{body}</GroupedScroll>
        </Screen>
    );
}
