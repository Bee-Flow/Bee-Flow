/**
 * Microsoft Teams meetings the person organised that ended in the last week,
 * and whether Teams has a recording (or only a transcript) for each (agent-hub
 * TeamsImportPanel), with the recent import jobs under them.
 *
 * Graph gives a recording to the organiser only, so only those are listed.
 */

import React from 'react';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { absoluteDate } from '@/shared/lib/display';

import { ImportRow } from './ImportRow';
import { BannerSlot, ReconnectBanner, RecordingsPane } from './RecordingsPane';
import { useTeamsImports, useTeamsRecordings } from '../hooks/queries';
import type { ImportFlow } from '../hooks/useImportFlow';
import type { TeamsConnection, TeamsRecording } from '../model/types';

const keyOf = (recording: TeamsRecording) => recording.eventId;

function recordingState(recording: TeamsRecording, t: TranslateFn): string | undefined {
    if (recording.recordingState === 'processing') return t('meetings.teams_recording_processing', 'Recording still processing, check again later');
    if (recording.recordingState === 'none') return t('meetings.gmeet_no_recording', 'No recording');
    return undefined;
}

function sourceNote(recording: TeamsRecording, t: TranslateFn): string | undefined {
    return recording.recordingState === 'transcript_only' ? t('meetings.teams_transcript_only', 'transcript only, no audio') : undefined;
}

function ConnectionBanner({ connection }: { connection: TeamsConnection | undefined }) {
    const t = useTranslation();
    if (!connection) return null;
    let text: string | null = null;
    if (connection.needsReauth) {
        text = t('meetings.teams_expired_desc', 'Reconnect to list and import the Teams meetings you organise again. Your settings are kept.');
    } else if (connection.microsoftConnected && !connection.teamsScopesGranted) {
        text = t(
            'meetings.teams_reconsent_desc',
            'Your Microsoft 365 account was connected before Teams recordings were supported. Reconnect to let Bee Flow list and import the meetings you organise — your Outlook and OneDrive access keeps working. Your Microsoft 365 admin may need to approve the new permissions.',
        );
    }
    return <BannerSlot banner={text ? <ReconnectBanner>{text}</ReconnectBanner> : null} />;
}

export function TeamsRecordingsList({ flow, onOpenNote }: { flow: ImportFlow; onOpenNote: (id: string) => void }) {
    const t = useTranslation();
    const query = useTeamsRecordings(true);
    const imports = useTeamsImports(true);
    return (
        <RecordingsPane<TeamsRecording>
            banner={<ConnectionBanner connection={query.data?.connection} />}
            query={{ ...query, data: query.data?.items }}
            imports={imports}
            keyExtractor={keyOf}
            callTitle={t('meetings.teams_call', 'Teams meeting')}
            icon="Users"
            reauthLabel={t('meetings.teams_reauthorize', 'Reconnect Microsoft 365')}
            onOpenNote={onOpenNote}
            renderItem={(item) => (
                <ImportRow
                    title={item.title || t('meetings.teams_call', 'Teams meeting')}
                    subtitle={[absoluteDate(item.start), sourceNote(item, t)].filter(Boolean).join(' · ')}
                    icon="Users"
                    busy={flow.busy === item.eventId}
                    locked={flow.busy !== null}
                    noteId={item.importedNoteId}
                    onImport={item.recordingState === 'available' || item.recordingState === 'transcript_only' ? () => flow.fromTeams(item) : undefined}
                    state={recordingState(item, t)}
                    onOpenNote={onOpenNote}
                />
            )}
            empty={{
                icon: 'Users',
                title: t('meetings.teams_empty_title', 'No Teams meetings found'),
                message: t(
                    'meetings.teams_empty_desc',
                    'Meetings you organised in Teams in the last week appear here. Start the recording in Teams (or let Bee Flow switch on automatic recording) — the recording is ready a few minutes after the meeting ends.',
                ),
            }}
        />
    );
}
