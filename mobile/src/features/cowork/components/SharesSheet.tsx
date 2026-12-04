/**
 * "Share", for a task's owner: who can see it (Can see) and who also answers what it asks (Can answer, one colleague at
 * most), each with Stop, then the colleagues it is not shared with yet. Giving someone Can answer while another
 * colleague has it says first that the other keeps Can see. Names only. The web's ShareBody and guided share
 * (agent-hub components/cowork/task/CoworkTaskPeople.tsx, CoworkGuidedShare.tsx).
 */

import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Button, Card, ErrorState, ListRow, LoadingState, Segmented, Sheet, Text, useToast } from '@/shared/ui';

import { useColleagues, useSaveShares, useShares } from '../hooks/people';
import { freeColleagues, nameOf, replacedApprover, withAccess, withoutAccess, type Colleague, type Share, type ShareRole } from '../model/people';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.md },
        share: { gap: theme.spacing.sm },
        row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
        name: { flex: 1 },
        actions: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
    });

interface Pending {
    userId: string;
    role: ShareRole;
}

function ShareRow({ share, name, busy, onRole, onStop }: { share: Share; name: string; busy: boolean; onRole: (role: ShareRole) => void; onStop: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <Card style={styles.share} testID={`cowork-share-${share.userId}`}>
            <View style={styles.row}>
                <Text variant="label" style={styles.name}>
                    {name}
                </Text>
                <Button label={t('cowork_task.share.stop', 'Stop')} size="sm" variant="ghost" disabled={busy} onPress={onStop} testID={`cowork-share-stop-${share.userId}`} />
            </View>
            <Segmented<ShareRole>
                options={[
                    { value: 'viewer', label: t('cowork_task.share.can_see', 'Can see'), disabled: busy },
                    { value: 'approver', label: t('cowork_task.share.can_answer', 'Can answer'), disabled: busy },
                ]}
                value={share.role}
                onChange={onRole}
                accessibilityLabel={t('cowork_task.share.what_they_do', 'What {name} can do', { name })}
                fullWidth
            />
        </Card>
    );
}

function ReplaceNote({ next, previous, busy, onConfirm, onKeep }: { next: string; previous: string; busy: boolean; onConfirm: () => void; onKeep: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <Card style={styles.share} testID="cowork-share-replace">
            <Text variant="body">
                {t('cowork_task.share.replace_approver', 'After confirmation, {next} will answer assignment questions. {previous} will keep view access.', { next, previous })}
            </Text>
            <View style={styles.actions}>
                <Button label={t('cowork_task.share.apply', 'Confirm access')} size="sm" loading={busy} onPress={onConfirm} testID="cowork-share-replace-confirm" />
                <Button label={t('common.cancel', 'Cancel')} size="sm" variant="ghost" onPress={onKeep} />
            </View>
        </Card>
    );
}

function ShareList({ id, colleagues, shares }: { id: string; colleagues: Colleague[]; shares: Share[] }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const [pending, setPending] = useState<Pending | null>(null);
    const save = useSaveShares(id, {
        onSuccess: () => setPending(null),
        onError: (error) => toast(describeError(error).message, 'error'),
    });
    const someone = t('cowork_task.shared.someone', 'a colleague');
    const name = (userId: string) => nameOf(userId, colleagues, shares, someone);
    const write = (next: Share[]) => save.mutate({ shares: next, expected: shares });
    const give = (userId: string, role: ShareRole) => {
        if (replacedApprover(shares, userId, role)) setPending({ userId, role });
        else write(withAccess(shares, userId, role, name(userId)));
    };
    const replaced = pending ? replacedApprover(shares, pending.userId, pending.role) : null;
    const free = freeColleagues(colleagues, shares);
    return (
        <View style={styles.root}>
            {shares.map((share) => (
                <ShareRow
                    key={share.userId}
                    share={share}
                    name={name(share.userId)}
                    busy={save.isPending}
                    onRole={(role) => (role === share.role ? undefined : give(share.userId, role))}
                    onStop={() => write(withoutAccess(shares, share.userId))}
                />
            ))}
            {pending && replaced ? (
                <ReplaceNote
                    next={name(pending.userId)}
                    previous={name(replaced.userId)}
                    busy={save.isPending}
                    onConfirm={() => write(withAccess(shares, pending.userId, pending.role, name(pending.userId)))}
                    onKeep={() => setPending(null)}
                />
            ) : null}
            {free.length > 0 ? (
                <View>
                    <Text variant="label" tone="tertiary">
                        {t('cowork_teamwork.choose_person', 'Choose a colleague')}
                    </Text>
                    {free.map((c) => (
                        <ListRow
                            key={c.id}
                            title={c.name || someone}
                            meta={t('cowork_task.share.share', 'Share')}
                            disabled={save.isPending}
                            onPress={() => write(withAccess(shares, c.id, 'viewer', c.name))}
                            testID={`cowork-share-add-${c.id}`}
                        />
                    ))}
                </View>
            ) : null}
            {colleagues.length === 0 ? (
                <Text variant="body" tone="secondary">
                    {t('cowork_task.share.nobody', 'There is nobody in your organisation to share it with yet.')}
                </Text>
            ) : null}
            <Text variant="caption" tone="tertiary">
                {t('cowork_task.share.hint', 'Can see: the assignment and its results. Can answer: also handles what it asks under Needs you. Only one colleague can answer. Nobody else can edit it.')}
            </Text>
        </View>
    );
}

function ShareBody({ id }: { id: string }) {
    const colleagues = useColleagues(id, true);
    const shares = useShares(id, true);
    if (colleagues.isLoading || shares.isLoading) return <LoadingState />;
    if (colleagues.isError || shares.isError || !colleagues.data || !shares.data) {
        return (
            <ErrorState
                error={colleagues.error ?? shares.error}
                onRetry={() => {
                    void colleagues.refetch();
                    void shares.refetch();
                }}
            />
        );
    }
    return <ShareList id={id} colleagues={colleagues.data.colleagues} shares={shares.data} />;
}

export function SharesSheet({ id, visible, onClose }: { id: string; visible: boolean; onClose: () => void }) {
    const t = useTranslation();
    return (
        <Sheet visible={visible} onClose={onClose} title={t('cowork_task.more.share', 'Share')}>
            {visible ? <ShareBody id={id} /> : null}
        </Sheet>
    );
}
