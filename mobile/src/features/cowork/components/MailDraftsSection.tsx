/**
 * "Drafts", on a task that starts on a mail: the counts, then the drafts its runs left in the mailbox, newest first,
 * each with its subject (nothing else of the mail), when, what became of it, the figures to check, and Open for one
 * still in Drafts. Below: try the task with an example mail, which writes the draft it would save as a run and touches
 * no mailbox. The web's CoworkTaskDrafts and MailDraftTry, without "Copy for another label".
 */

import React, { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { timeAgo, useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Badge, Button, Card, ErrorState, LoadingState, Section, Sheet, Text, TextField, useToast } from '@/shared/ui';

import { useMailDrafts, useTryMailDraft } from '../hooks/mailDrafts';
import { draftLink, statusWords, totalsLine, type MailDraftRow } from '../model/mailDrafts';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.sm },
        draft: { gap: theme.spacing.xs },
        row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
        subject: { flex: 1 },
        form: { gap: theme.spacing.md },
    });

function DraftCard({ row }: { row: MailDraftRow }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const link = draftLink(row);
    return (
        <Card style={styles.draft} testID={`cowork-draft-${row.runId}`}>
            <View style={styles.row}>
                <Text variant="body" style={styles.subject} numberOfLines={2}>
                    {row.subject || t('cowork_task.drafts.no_subject', '(no subject)')}
                </Text>
                <Badge label={statusWords(row.status, t)} tone={row.status === 'waiting' ? 'warning' : 'neutral'} />
            </View>
            {row.startedAt ? (
                <Text variant="caption" tone="tertiary">
                    {timeAgo(row.startedAt)}
                </Text>
            ) : null}
            {row.unverified.length > 0 ? (
                <Text variant="caption" tone="warning" testID={`cowork-draft-check-${row.runId}`}>
                    {t('cowork_task.drafts.check', 'Check: {figures} (not in the mail)', { figures: row.unverified.join(', ') })}
                </Text>
            ) : null}
            {link ? <Button label={t('cowork_task.drafts.open', 'Open in Outlook')} size="sm" variant="ghost" iconName="ExternalLink" onPress={() => void Linking.openURL(link)} /> : null}
        </Card>
    );
}

function TrySheet({ id, visible, onClose }: { id: string; visible: boolean; onClose: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const [subject, setSubject] = useState('');
    const [body, setBody] = useState('');
    const go = useTryMailDraft(id, {
        onSuccess: () => {
            setSubject('');
            setBody('');
            onClose();
            toast(t('cowork_task.drafts.try_started', 'The try is running. The draft it would save appears under Runs; nothing goes to Outlook.'));
        },
        onError: (error) => toast(describeError(error).message, 'error'),
    });
    return (
        <Sheet visible={visible} onClose={onClose} title={t('cowork_task.drafts.try', 'Try with an example mail')}>
            <View style={styles.form}>
                <TextField label={t('cowork_task.drafts.try_subject', 'Subject')} value={subject} onChangeText={setSubject} maxLength={300} testID="cowork-draft-try-subject" />
                <TextField label={t('cowork_task.drafts.try_body', 'The mail')} value={body} onChangeText={setBody} maxLength={20000} multiline testID="cowork-draft-try-body" />
                <Text variant="caption" tone="tertiary">
                    {t('cowork_task.drafts.try_hint', 'Use an example without real customer data. In a try the agent reads its knowledge bases only, not your connections.')}
                </Text>
                <Button
                    label={t('cowork_task.drafts.try_go', 'Write the draft')}
                    disabled={!body.trim()}
                    loading={go.isPending}
                    onPress={() => go.mutate({ subject, body })}
                    testID="cowork-draft-try-go"
                />
            </View>
        </Sheet>
    );
}

function DraftList({ id }: { id: string }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const drafts = useMailDrafts(id, true);
    if (drafts.isLoading) return <LoadingState />;
    if (drafts.isError || !drafts.data) return <ErrorState error={drafts.error} onRetry={() => void drafts.refetch()} />;
    const { drafts: rows, totals } = drafts.data;
    if (rows.length === 0) {
        return (
            <Text variant="body" tone="secondary">
                {t('cowork_task.drafts.empty', 'No drafts yet. They appear here once a mail has started this assignment.')}
            </Text>
        );
    }
    return (
        <View style={styles.root}>
            <Text variant="body" testID="cowork-drafts-totals">
                {totalsLine(totals, t)}
            </Text>
            {rows.map((row) => (
                <DraftCard key={row.runId} row={row} />
            ))}
            <Text variant="caption" tone="tertiary">
                {t('cowork_task.drafts.hint', 'What became of a draft is checked in Outlook when you open this list. A draft is only ever sent by a person.')}
            </Text>
        </View>
    );
}

export function MailDraftsSection({ id }: { id: string }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const [trying, setTrying] = useState(false);
    return (
        <Section title={t('cowork_task.history.drafts', 'Drafts')}>
            <View style={styles.root}>
                <DraftList id={id} />
                <Button label={t('cowork_task.drafts.try', 'Try with an example mail')} variant="secondary" size="sm" onPress={() => setTrying(true)} testID="cowork-draft-try" />
            </View>
            <TrySheet id={id} visible={trying} onClose={() => setTrying(false)} />
        </Section>
    );
}
