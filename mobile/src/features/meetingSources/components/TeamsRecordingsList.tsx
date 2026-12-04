/**
 * Microsoft Teams meetings the person organised that ended in the last week,
 * and whether Teams has a recording (or only a transcript) for each (agent-hub
 * TeamsImportPanel), with the recent import jobs under them.
 *
 * Graph gives a recording to the organiser only, so only those are listed.
 */

import { useRouter } from 'expo-router';
import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { absoluteDate } from '@/shared/lib/display';
import { QueryList } from '@/shared/patterns';
import { Banner, Button, Section } from '@/shared/ui';

import { ImportRow } from './ImportRow';
import { useTeamsImports, useTeamsRecordings } from '../hooks/queries';
import type { ImportFlow } from '../hooks/useImportFlow';
import type { MeetImportJob, TeamsConnection, TeamsRecording } from '../model/types';

const styles = StyleSheet.create({
    jobs: { paddingTop: 16 },
    jobsAlone: { flexGrow: 0, flexShrink: 1 },
    banner: { paddingHorizontal: 16, paddingBottom: 8 },
});

const keyOf = (recording: TeamsRecording) => recording.eventId;

function recordingState(recording: TeamsRecording, t: TranslateFn): string | undefined {
    if (recording.recordingState === 'processing') return t('meetings.teams_recording_processing', 'Recording still processing, check again later');
    if (recording.recordingState === 'none') return t('meetings.gmeet_no_recording', 'No recording');
    return undefined;
}

function sourceNote(recording: TeamsRecording, t: TranslateFn): string | undefined {
    return recording.recordingState === 'transcript_only' ? t('meetings.teams_transcript_only', 'transcript only, no audio') : undefined;
}

/** Only a job that gave up is a failure; `needs_reauth` waits for Microsoft to be reconnected. */
function jobState(job: MeetImportJob, t: TranslateFn): string {
    if (job.status === 'pending' || job.status === 'awaiting_artifacts') return t('meetings.gmeet_processing', 'Processing…');
    if (job.status === 'duplicate') return t('mobile.recording.import_duplicate', 'Imported by a colleague');
    if (job.status === 'needs_reauth') return t('meetings.teams_reauthorize', 'Reconnect Microsoft 365');
    if (job.status === 'skipped') return t('mobile.recording.import_skipped', 'Skipped');
    return t('meetings.import_failed', 'Import failed');
}

function ImportJobs({ onOpenNote }: { onOpenNote: (id: string) => void }) {
    const t = useTranslation();
    const router = useRouter();
    const jobs = useTeamsImports(true).data ?? [];
    if (!jobs.length) return null;
    return (
        <View style={styles.jobs}>
            <Section title={t('mobile.recording.auto_imports', 'Automatic imports this week')}>
                {jobs.map((job) => (
                    <ImportRow
                        key={job.id}
                        title={job.title || t('meetings.teams_call', 'Teams meeting')}
                        subtitle={absoluteDate(job.meetingStart)}
                        icon="Users"
                        busy={false}
                        locked
                        noteId={job.transcriptionId}
                        state={jobState(job, t)}
                        onStatePress={job.status === 'needs_reauth' ? () => router.push('/integrations') : undefined}
                        onOpenNote={onOpenNote}
                    />
                ))}
            </Section>
        </View>
    );
}

function ConnectionBanner({ connection }: { connection: TeamsConnection | undefined }) {
    const t = useTranslation();
    const router = useRouter();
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
    if (!text) return null;
    return (
        <View style={styles.banner}>
            <Banner
                tone="warning"
                action={<Button label={t('meetings.upcoming_reconnect', 'Reconnect')} variant="ghost" size="sm" onPress={() => router.push('/integrations')} />}
            >
                {text}
            </Banner>
        </View>
    );
}

export function TeamsRecordingsList({ flow, onOpenNote }: { flow: ImportFlow; onOpenNote: (id: string) => void }) {
    const t = useTranslation();
    const query = useTeamsRecordings(true);
    const imports = useTeamsImports(true);
    const items = query.data?.items;
    const hasRows = !query.isLoading && (items?.length ?? 0) > 0;
    const jobs = <ImportJobs onOpenNote={onOpenNote} />;
    return (
        <>
            <ConnectionBanner connection={query.data?.connection} />
            <QueryList<TeamsRecording>
                query={{ ...query, data: items, refetch: () => Promise.all([query.refetch(), imports.refetch()]) }}
                keyExtractor={keyOf}
                renderItem={({ item }) => (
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
                ListFooterComponent={hasRows ? jobs : null}
                empty={{
                    icon: 'Users',
                    title: t('meetings.teams_empty_title', 'No Teams meetings found'),
                    message: t(
                        'meetings.teams_empty_desc',
                        'Meetings you organised in Teams in the last week appear here. Start the recording in Teams (or let Bee Flow switch on automatic recording) — the recording is ready a few minutes after the meeting ends.',
                    ),
                }}
            />
            {hasRows ? null : <ScrollView style={styles.jobsAlone}>{jobs}</ScrollView>}
        </>
    );
}
