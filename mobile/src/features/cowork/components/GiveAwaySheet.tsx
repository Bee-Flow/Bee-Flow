/**
 * "Give this assignment away": choose a colleague (names only), then say what happens before it does: they get a
 * paused copy and approve its steps first, it leaves the owner's list with its runs, and a start on an event does not
 * go along. The web's GiveAwayBody (agent-hub components/cowork/task/CoworkTaskPeople.tsx).
 */

import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Button, Card, ErrorState, LoadingState, OptionRow, Sheet, Text, useToast } from '@/shared/ui';

import { useColleagues, useHandOver } from '../hooks/people';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.md },
        confirm: { gap: theme.spacing.sm },
        actions: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
    });

function GiveAwayBody({ id, title, onGone }: { id: string; title: string; onGone: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const info = useColleagues(id, true);
    const [who, setWho] = useState<string | null>(null);
    const handOver = useHandOver(id, { onSuccess: onGone, onError: (error) => toast(describeError(error).message, 'error') });
    if (info.isLoading) return <LoadingState />;
    if (info.isError || !info.data) return <ErrorState error={info.error} onRetry={() => void info.refetch()} />;
    const { colleagues, dropsStart } = info.data;
    if (colleagues.length === 0) {
        return (
            <Text variant="body" tone="secondary">
                {t('cowork_task.give.nobody', 'There is nobody in your organisation to give it to.')}
            </Text>
        );
    }
    const chosen = colleagues.find((c) => c.id === who) ?? null;
    return (
        <View style={styles.root}>
            <View>
                <Text variant="label" tone="tertiary">
                    {t('cowork_task.hand.new_owner', 'New owner')}
                </Text>
                {colleagues.map((c) => (
                    <OptionRow key={c.id} label={c.name || t('cowork_task.shared.someone', 'a colleague')} selected={c.id === who} onPress={() => setWho(c.id)} disabled={handOver.isPending} testID={`cowork-give-to-${c.id}`} />
                ))}
            </View>
            {chosen ? (
                <Card style={styles.confirm} testID="cowork-give-confirm">
                    <Text variant="body">
                        {t('cowork_task.give.confirm', "Give '{title}' to {name}? {name} gets a paused copy and approves its steps first. The assignment leaves your list, with its runs.", {
                            title,
                            name: chosen.name,
                        })}
                    </Text>
                    {dropsStart ? (
                        <Text variant="caption" tone="secondary">
                            {t('cowork_task.give.drops_start', 'How it starts does not go along: the new owner chooses that.')}
                        </Text>
                    ) : null}
                    <View style={styles.actions}>
                        <Button label={t('cowork_task.give.go', 'Give it away')} variant="danger" loading={handOver.isPending} onPress={() => handOver.mutate(chosen.id)} testID="cowork-give-go" />
                        <Button label={t('cowork_task.keep_it', 'Keep it')} variant="ghost" onPress={() => setWho(null)} />
                    </View>
                </Card>
            ) : null}
        </View>
    );
}

export function GiveAwaySheet({ id, title, visible, onClose, onGone }: { id: string; title: string; visible: boolean; onClose: () => void; onGone: () => void }) {
    const t = useTranslation();
    return (
        <Sheet visible={visible} onClose={onClose} title={t('cowork_task.people.give', 'Give this assignment away')}>
            {visible ? <GiveAwayBody id={id} title={title} onGone={onGone} /> : null}
        </Sheet>
    );
}
