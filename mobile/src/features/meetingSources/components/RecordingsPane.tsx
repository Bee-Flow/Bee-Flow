/**
 * What the Meet and Teams recording lists share: the connection banner above,
 * the QueryList of recordings, and the automatic-imports feed that is the
 * list's footer when there are rows and stands under it otherwise (QueryList
 * drops its footer while loading, failed or empty).
 */

import { useRouter } from 'expo-router';
import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { absoluteDate } from '@/shared/lib/display';
import { QueryList } from '@/shared/patterns';
import { Banner, Button, Section, type EmptyStateProps } from '@/shared/ui';

import { ImportRow } from './ImportRow';
import type { MeetImportJob } from '../model/types';

const styles = StyleSheet.create({
    jobs: { paddingTop: 16 },
    // Under an empty or loading list: its natural height, scrolling once it outgrows the screen.
    jobsAlone: { flexGrow: 0, flexShrink: 1 },
    banner: { paddingHorizontal: 16, paddingBottom: 8 },
});

/**
 * The chip of a job without a note. Only a job that gave up is a failure:
 * `duplicate` waits on a colleague's import of the same conference (it goes
 * back to pending when that one gives up), `needs_reauth` is parked until the
 * account is reconnected and then resumes.
 */
export function jobState(job: MeetImportJob, t: TranslateFn, reauthLabel: string): string {
    if (job.status === 'pending' || job.status === 'awaiting_artifacts') return t('meetings.gmeet_processing', 'Processing…');
    if (job.status === 'duplicate') return t('mobile.recording.import_duplicate', 'Imported by a colleague');
    if (job.status === 'needs_reauth') return reauthLabel;
    if (job.status === 'skipped') return t('mobile.recording.import_skipped', 'Skipped');
    return t('meetings.import_failed', 'Import failed');
}

function ImportJobs({
    jobs,
    callTitle,
    icon,
    reauthLabel,
    onOpenNote,
}: {
    jobs: readonly MeetImportJob[];
    callTitle: string;
    icon: 'Video' | 'Users';
    reauthLabel: string;
    onOpenNote: (id: string) => void;
}) {
    const t = useTranslation();
    const router = useRouter();
    if (!jobs.length) return null;
    return (
        <View style={styles.jobs}>
            <Section title={t('mobile.recording.auto_imports', 'Automatic imports this week')}>
                {jobs.map((job) => (
                    <ImportRow
                        key={job.id}
                        title={job.title || callTitle}
                        subtitle={absoluteDate(job.meetingStart)}
                        icon={icon}
                        busy={false}
                        locked
                        noteId={job.transcriptionId}
                        state={jobState(job, t, reauthLabel)}
                        onStatePress={job.status === 'needs_reauth' ? () => router.push('/integrations') : undefined}
                        onOpenNote={onOpenNote}
                    />
                ))}
            </Section>
        </View>
    );
}

/** A warning banner with the "Reconnect" button to the integrations screen. */
export function ReconnectBanner({ children }: { children: React.ReactNode }) {
    const t = useTranslation();
    const router = useRouter();
    return (
        <Banner
            tone="warning"
            action={<Button label={t('meetings.upcoming_reconnect', 'Reconnect')} variant="ghost" size="sm" onPress={() => router.push('/integrations')} />}
        >
            {children}
        </Banner>
    );
}

/** The padded slot a connection banner sits in; nothing without a banner. */
export function BannerSlot({ banner }: { banner: React.ReactNode }) {
    return banner ? <View style={styles.banner}>{banner}</View> : null;
}

export interface RecordingsPaneProps<T> {
    /** The connection banner (a `ConnectionBannerSlot`, which draws nothing without one). */
    banner: React.ReactNode;
    query: { data: readonly T[] | undefined; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
    /** The imports query: pull-to-refresh re-reads the jobs feed along with the recordings. */
    imports: { data: readonly MeetImportJob[] | undefined; refetch: () => unknown };
    keyExtractor: (item: T) => string;
    renderItem: (item: T) => React.ReactElement;
    empty: EmptyStateProps;
    callTitle: string;
    icon: 'Video' | 'Users';
    reauthLabel: string;
    onOpenNote: (id: string) => void;
}

export function RecordingsPane<T>({
    banner,
    query,
    imports,
    keyExtractor,
    renderItem,
    empty,
    callTitle,
    icon,
    reauthLabel,
    onOpenNote,
}: RecordingsPaneProps<T>) {
    // QueryList's Rows branch, the only one that renders a footer.
    const hasRows = !query.isLoading && (query.data?.length ?? 0) > 0;
    const jobs = <ImportJobs jobs={imports.data ?? []} callTitle={callTitle} icon={icon} reauthLabel={reauthLabel} onOpenNote={onOpenNote} />;
    return (
        <>
            {banner}
            <QueryList<T>
                query={{ ...query, refetch: () => Promise.all([query.refetch(), imports.refetch()]) }}
                keyExtractor={keyExtractor}
                renderItem={({ item }) => renderItem(item)}
                ListFooterComponent={hasRows ? jobs : null}
                empty={empty}
            />
            {hasRows ? null : <ScrollView style={styles.jobsAlone}>{jobs}</ScrollView>}
        </>
    );
}
