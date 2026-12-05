/**
 * Google Meet meetings that ended in the last week and whether each has a
 * recording (agent-hub GoogleMeetImportPanel.jsx), and under them the recent
 * automatic imports (GET /gmeet-imports), so a note that auto-import made — or
 * failed to make — can be found from here too.
 *
 * The imports feed does not depend on the recordings list: with no Google
 * session, missing Meet scopes or no meeting this week the recordings come
 * back empty while the week's (failed) imports still exist, and that is when
 * they matter most (see RecordingsPane).
 */

import { useRouter } from 'expo-router';
import React from 'react';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { absoluteDate } from '@/shared/lib/display';
import { Banner, Button } from '@/shared/ui';

import { ImportRow } from './ImportRow';
import { BannerSlot, ReconnectBanner, RecordingsPane } from './RecordingsPane';
import { useMeetImports, useMeetRecordings } from '../hooks/queries';
import type { ImportFlow } from '../hooks/useImportFlow';
import type { MeetConnection, MeetRecording } from '../model/types';

const keyOf = (recording: MeetRecording) => recording.eventId;

function recordingState(recording: MeetRecording, t: TranslateFn): string | undefined {
    if (recording.recordingState === 'processing') return t('meetings.gmeet_processing', 'Processing…');
    if (recording.recordingState === 'none') return t('meetings.gmeet_no_recording', 'No recording');
    return undefined;
}

/**
 * Why the list may be empty for a reason other than "no recordings": an
 * expired grant first (the stored scopes survive it, so the scope check alone
 * says all is well), then no connection, then a connection without Meet.
 */
function ConnectionBanner({ connection }: { connection: MeetConnection | undefined }) {
    const t = useTranslation();
    const router = useRouter();
    if (!connection) return null;
    let banner: React.ReactNode = null;
    if (connection.needsReauth) {
        banner = (
            <ReconnectBanner>
                {t(
                    'mobile.recording.gmeet_access_expired',
                    'Your Google access expired. Reconnect Google to see and import your Meet meetings.',
                )}
            </ReconnectBanner>
        );
    } else if (!connection.googleConnected) {
        // Only an installation with a Google OAuth client can be connected to.
        banner = connection.googleConfigured ? (
            <Banner
                tone="info"
                icon="Video"
                action={
                    <Button
                        label={t('meetings.upcoming_settings_integrations', 'Settings → Connections')}
                        variant="ghost"
                        size="sm"
                        onPress={() => router.push('/integrations')}
                    />
                }
            >
                {t('meetings.upcoming_connect_google', 'Connect Google Workspace to see your Meet meetings here —')}
            </Banner>
        ) : null;
    } else if (!connection.meetScopesGranted) {
        banner = (
            <ReconnectBanner>
                {t(
                    'meetings.gmeet_reconsent_desc',
                    'Your Google account was connected before Meet recordings were supported. Re-authorize to let Bee Flow list and import your Meet recordings — your other Google integrations keep working.',
                )}
            </ReconnectBanner>
        );
    }
    return <BannerSlot banner={banner} />;
}

export function MeetRecordingsList({ flow, onOpenNote }: { flow: ImportFlow; onOpenNote: (id: string) => void }) {
    const t = useTranslation();
    const query = useMeetRecordings(true);
    const imports = useMeetImports(true);
    return (
        <RecordingsPane<MeetRecording>
            banner={<ConnectionBanner connection={query.data?.connection} />}
            query={{ ...query, data: query.data?.items }}
            imports={imports}
            keyExtractor={keyOf}
            callTitle={t('meetings.gmeet_call', 'Meet call')}
            icon="Video"
            reauthLabel={t('mobile.recording.import_needs_reauth', 'Reconnect Google')}
            onOpenNote={onOpenNote}
            renderItem={(item) => (
                <ImportRow
                    title={item.title || t('meetings.gmeet_call', 'Meet call')}
                    subtitle={absoluteDate(item.start)}
                    icon="Video"
                    busy={flow.busy === item.eventId}
                    locked={flow.busy !== null}
                    noteId={item.importedNoteId}
                    onImport={item.recordingState === 'available' ? () => flow.fromMeet(item) : undefined}
                    state={recordingState(item, t)}
                    onOpenNote={onOpenNote}
                />
            )}
            empty={{
                icon: 'Video',
                title: t('meetings.gmeet_empty_title', 'No Meet recordings found'),
                message: t(
                    'meetings.gmeet_empty_desc',
                    'Record a meeting in Google Meet (the host starts the recording). Finished recordings appear here shortly after the meeting ends.',
                ),
            }}
        />
    );
}
