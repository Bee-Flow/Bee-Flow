/**
 * What stands between a provider and its meetings, one banner per reason, in
 * the web's words: Talk's recording backend missing (for an account with
 * Nextcloud), Google access expired, Google not connected (when the
 * installation has Google set up) or connected without the Meet permissions,
 * or a provider that did not answer.
 *
 * The web reconnects Google in a popup; the phone sends the person to
 * Integrations, where Google is connected.
 */

import { useRouter } from 'expo-router';
import React from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation, type TranslateFn } from '@/core/i18n';
import { Banner, Button, Text } from '@/shared/ui';

import type { Upcoming } from '../hooks/useUpcoming';
import { showConnectGoogle, showTalkBackendNotice } from '../model/banners';
import type { TeamsConnection } from '../model/types';

/** One line: are the recorded Teams meetings the person organises imported by themselves? */
export function teamsAutoImportText(autoImport: boolean, orgOff: boolean, t: TranslateFn): string {
    if (autoImport) return t('meeting_notes.teams_auto_on', 'Teams: recorded meetings you organise are imported automatically.');
    if (orgOff) return t('meeting_notes.teams_auto_org_off', 'Teams: your admin has turned automatic import off.');
    return t('meeting_notes.teams_auto_off', 'Teams: recorded meetings you organise are not imported automatically.');
}

function ProviderError({ title, error }: { title: string; error: unknown }) {
    return (
        <Banner tone="error">
            <Text variant="caption" weight="semibold">
                {title}
            </Text>
            <Text variant="caption" tone="secondary">
                {describeError(error).message}
            </Text>
        </Banner>
    );
}

type TeamsState = 'expired' | 'scopes' | 'ready' | null;

function teamsStateOf(connection: TeamsConnection | null): TeamsState {
    if (!connection) return null;
    if (connection.needsReauth) return 'expired';
    if (connection.teamsScopesGranted) return 'ready';
    return connection.microsoftConnected ? 'scopes' : null;
}

function TeamsBanners({ teams }: { teams: Upcoming['teams'] }) {
    const t = useTranslation();
    const router = useRouter();
    const state = teamsStateOf(teams.isSuccess ? teams.data.connection : null);
    const toIntegrations = (label: string) => (
        <Button label={label} variant="ghost" size="sm" onPress={() => router.push('/integrations')} />
    );
    if (state === 'expired') {
        return (
            <Banner tone="warning" action={toIntegrations(t('meetings.teams_reauthorize', 'Reconnect Microsoft 365'))}>
                {t(
                    'meetings.upcoming_teams_expired',
                    'Your Microsoft 365 connection has expired, so your Teams meetings cannot be listed. Reconnect to continue.',
                )}
            </Banner>
        );
    }
    if (state === 'scopes') {
        return (
            <Banner tone="warning" action={toIntegrations(t('meetings.upcoming_reconnect', 'Reconnect'))}>
                {t(
                    'meetings.upcoming_teams_scopes',
                    "Your Microsoft 365 connection doesn't include Teams meeting permissions yet — reconnect to import the Teams meetings you organise.",
                )}
            </Banner>
        );
    }
    if (state !== 'ready') return null;
    const on = teams.data?.autoImport === true;
    const orgOff = teams.data?.autoImportOrgOff === true;
    return (
        <Banner
            tone="info"
            icon="Users"
            action={
                on || orgOff ? undefined : (
                    <Button label={t('meeting_notes.teams_auto_turn_on', 'Turn on')} variant="ghost" size="sm" onPress={() => router.push('/upcoming-meetings/teams')} />
                )
            }
        >
            {teamsAutoImportText(on, orgOff, t)}
        </Banner>
    );
}

export function UpcomingBanners({ upcoming }: { upcoming: Upcoming }) {
    const t = useTranslation();
    const router = useRouter();
    const { talk, meet, teams, connection, talkConnected } = upcoming;
    const toIntegrations = (label: string) => (
        <Button label={label} variant="ghost" size="sm" onPress={() => router.push('/integrations')} />
    );
    return (
        <>
            {showTalkBackendNotice(talk.data, talkConnected) ? (
                <Banner tone="warning">
                    {t(
                        'meetings.upcoming_talk_backend',
                        "The Nextcloud Talk recording backend isn't configured, so auto-record is unavailable. You can still import finished recordings.",
                    )}
                </Banner>
            ) : null}
            {connection && connection.needsReauth ? (
                <Banner tone="warning" action={toIntegrations(t('meetings.upcoming_reconnect', 'Reconnect'))}>
                    {t(
                        'mobile.recording.gmeet_access_expired',
                        'Your Google access expired. Reconnect Google to see and import your Meet meetings.',
                    )}
                </Banner>
            ) : null}
            {showConnectGoogle(connection) ? (
                <Banner tone="info" icon="Video" action={toIntegrations(t('meetings.upcoming_settings_integrations', 'Settings → Connections'))}>
                    {t('meetings.upcoming_connect_google', 'Connect Google Workspace to see your Meet meetings here —')}
                </Banner>
            ) : null}
            {connection && !connection.needsReauth && connection.googleConnected && !connection.meetScopesGranted ? (
                <Banner tone="warning" action={toIntegrations(t('meetings.upcoming_reconnect', 'Reconnect'))}>
                    {t(
                        'meetings.upcoming_meet_scopes',
                        "Your Google connection doesn't include Meet permissions yet — reconnect to enable auto-import.",
                    )}
                </Banner>
            ) : null}
            <TeamsBanners teams={teams} />
            {talk.isError ? (
                <ProviderError title={t('meetings.upcoming_talk_failed', "Couldn't load Nextcloud Talk meetings")} error={talk.error} />
            ) : null}
            {teams.isError ? (
                <ProviderError title={t('meetings.upcoming_teams_failed', "Couldn't load Microsoft Teams meetings")} error={teams.error} />
            ) : null}
            {meet.isError ? (
                <ProviderError title={t('meetings.upcoming_meet_failed', "Couldn't load Google Meet meetings")} error={meet.error} />
            ) : null}
        </>
    );
}
