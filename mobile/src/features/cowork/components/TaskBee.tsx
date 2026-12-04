/**
 * Talk to Bee about this task, on its screen: the conversation of this visit (Bee's answer appears as it is written),
 * the answers Bee suggests as one-tap replies, and the box to ask in. A change Bee works out shows up above as a
 * proposal to approve; while it is worked out, that is said here. The web's task/CoworkTaskBee.tsx with
 * TaskMessageInput.tsx.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Button, Section, Spinner, Text, TextField } from '@/shared/ui';

import { useTaskConversation } from '../hooks/conversation';
import type { CoworkMessage } from '../model/conversation';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.sm },
        line: { maxWidth: '88%', paddingHorizontal: theme.spacing.md, paddingVertical: theme.spacing.sm, borderRadius: theme.radii.md },
        mine: { alignSelf: 'flex-end', backgroundColor: theme.colors.bgTertiary },
        bee: { alignSelf: 'flex-start', borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.borderSubtle },
        row: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs },
        working: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
    });

function Line({ message, index }: { message: CoworkMessage; index: number }) {
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={[styles.line, message.role === 'user' ? styles.mine : styles.bee]} testID={`cowork-talk-line-${index}`}>
            <Text variant="body" selectable>
                {message.text}
            </Text>
        </View>
    );
}

export function TaskBee({ scheduleId, live }: { scheduleId: string; live: boolean }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const talk = useTaskConversation(scheduleId, live);
    return (
        <Section title={t('cowork_task.talk.label', 'Conversation with Bee')}>
            <View style={styles.root}>
                {talk.messages.map((m, i) => (
                    <Line key={`${i}-${m.role}`} message={m} index={i} />
                ))}
                {talk.changing ? (
                    <View style={styles.working}>
                        <Spinner size="small" />
                        <Text variant="caption" tone="secondary">
                            {t('cowork_task.status.changing', 'Working on a change')}
                        </Text>
                    </View>
                ) : null}
                {talk.responses.length > 0 ? (
                    <View style={styles.row}>
                        {talk.responses.map((r) => (
                            <Button key={r} label={r} size="sm" variant="secondary" disabled={talk.sending} onPress={() => talk.send(r)} />
                        ))}
                    </View>
                ) : null}
                <TextField
                    placeholder={t('cowork_task.orb.talk', 'Ask Bee…')}
                    accessibilityLabel={t('cowork_task.orb.talk', 'Ask Bee…')}
                    value={talk.text}
                    onChangeText={talk.setText}
                    multiline
                    error={talk.failure || null}
                    testID="cowork-talk-input"
                />
                <Button
                    label={t('cowork_task.orb.send', 'Send message')}
                    size="sm"
                    disabled={talk.sending || !talk.text.trim()}
                    loading={talk.sending}
                    onPress={() => talk.send()}
                    testID="cowork-talk-send"
                />
            </View>
        </Section>
    );
}
