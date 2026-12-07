/**
 * The report a failed answer offers: what the person was doing and what went
 * wrong, optionally the conversation, sent to the organisation's administrator.
 */

import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { postProblemReport } from '@/features/chat/api/problemReport';
import { useTranscriptActions } from '@/features/chat/hooks/transcriptActions';
import { Button, CheckRow, Sheet, Text, TextField, useToast } from '@/shared/ui';

export function ReportProblemSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
    const t = useTranslation();
    const { toast } = useToast();
    const actions = useTranscriptActions();
    const { feedback } = actions;
    // Never from an incognito chat: the report is stored for the administrator.
    const conversation = actions.incognito ? undefined : actions.conversation;
    const [comment, setComment] = useState('');
    const [include, setInclude] = useState(false);
    const [sending, setSending] = useState(false);
    const [failed, setFailed] = useState(false);

    const send = async () => {
        setSending(true);
        setFailed(false);
        try {
            await postProblemReport({
                comment,
                conversationId: feedback?.conversationId,
                agentId: feedback?.agentId,
                agentName: feedback?.agentName,
                conversation: include && conversation ? conversation() : undefined,
                screen: 'chat',
            });
            toast(t('trust.report_sent', 'Sent to your administrator. You get a notification when it is solved.'));
            setComment('');
            setInclude(false);
            onClose();
        } catch {
            setFailed(true);
        } finally {
            setSending(false);
        }
    };

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={t('trust.report_title', 'Report a problem')}
            subtitle={t('trust.report_intro', "Your organisation's administrator gets this. It stays inside Bee Flow.")}
        >
            <Text variant="label">{t('trust.report_question', 'What were you trying to do, and what went wrong?')}</Text>
            <TextField value={comment} onChangeText={setComment} multiline maxLines={5} />
            {conversation ? (
                <CheckRow
                    checked={include}
                    onToggle={() => setInclude((v) => !v)}
                    label={t('trust.report_attach', 'Add this conversation')}
                />
            ) : null}
            {include ? (
                <Text variant="caption" tone="tertiary">
                    {t('trust.report_attach_hint', 'Your administrator can read it. It is stored the way your conversations are, and removed automatically after a while.')}
                </Text>
            ) : null}
            {failed ? (
                <Text variant="caption" tone="error">
                    {t('trust.report_failed', 'Not sent. Check your connection and try again; your text is still here.')}
                </Text>
            ) : null}
            <Button
                label={t('trust.report_send', 'Send to my administrator')}
                onPress={() => void send()}
                loading={sending}
                disabled={comment.trim().length === 0}
            />
        </Sheet>
    );
}
