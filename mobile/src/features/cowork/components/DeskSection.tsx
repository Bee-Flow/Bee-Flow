/**
 * The desk a task is on or invited to, on its screen. An invitation: who invited it, Accept (with the start it carries,
 * if any) and Decline. On a desk: a colleague's task that starts after this one asks for each result, and the owner
 * sends it or stops that; which desk role decides its questions; and Take it off the desk, behind a question. Nothing
 * shows for a task on no desk: making a desk and putting tasks on one is desktop work. The web's InvitationCard,
 * PassBody and MemberRole.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { useConfirm } from '@/shared/patterns';
import { Button, Card, OptionRow, Section, Text, useToast } from '@/shared/ui';

import { useDeskActions, useDeskView, useItemDesk } from '../hooks/desks';
import { followersOf, type DeskMember, type ItemDesk, type PlannedStart } from '../model/desks';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.sm },
        card: { gap: theme.spacing.sm },
        actions: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
    });

type Actions = ReturnType<typeof useDeskActions>;

function Invitation({ desk, title, actions }: { desk: ItemDesk; title: string; actions: Actions }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const said = (start: PlannedStart | null) =>
        toast(
            !start
                ? t('cowork_home.done.joined', 'Accepted. It is on the desk now.')
                : start.applied
                  ? t('cowork_desks.planned_applied', 'Accepted. It starts after "{after}" now.', { after: start.afterTitle })
                  : t('cowork_desks.planned_refused', 'Accepted. It could not start after "{after}": {reason}', { after: start.afterTitle, reason: start.reason ?? '' }),
        );
    const start = desk.plannedAfter;
    const busy = actions.accept.isPending || actions.leave.isPending;
    return (
        <Card style={styles.card} testID="cowork-desk-invitation">
            <Text variant="body">
                {desk.invitedBy
                    ? t('cowork_home.need.invitation', '{name} invited this assignment to the desk “{desk}”', { name: desk.invitedBy, desk: desk.name })
                    : t('mobile.cowork.desk.invited', 'This assignment is invited to the desk “{desk}”', { desk: desk.name })}
            </Text>
            <Text variant="caption" tone="secondary">
                {t('cowork_home.need.invitation_sub', 'It joins only when you accept, and it keeps running as you.')}
            </Text>
            <View style={styles.actions}>
                <Button
                    label={
                        start
                            ? t('cowork_desks.accept_and_start', 'Accept, and start "{title}" after {owner}\'s "{after}"', { title, owner: start.ownerName, after: start.title })
                            : t('cowork_home.need.accept', 'Accept')
                    }
                    size="sm"
                    disabled={busy}
                    loading={actions.accept.isPending}
                    onPress={() => actions.accept.mutate(desk.id, { onSuccess: said })}
                    testID="cowork-desk-accept"
                />
                <Button
                    label={t('cowork_home.need.decline', 'Decline')}
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onPress={() => actions.leave.mutate(desk.id, { onSuccess: () => toast(t('cowork_home.done.declined', 'Declined.')) })}
                    testID="cowork-desk-decline"
                />
            </View>
        </Card>
    );
}

function Follower({ deskId, member, actions }: { deskId: string; member: DeskMember; actions: Actions }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const busy = actions.allow.isPending || actions.withdraw.isPending;
    const allowed = member.handOff === 'allowed';
    const vars = { owner: member.ownerName, title: member.title };
    return (
        <Card style={styles.card} testID={`cowork-desk-follower-${member.scheduleId}`}>
            <Text variant="body">
                {allowed
                    ? t('cowork_task.pass.allowed', "Each result goes to {owner}'s assignment '{title}'.", vars)
                    : t('cowork_task.pass.waiting', "{owner}'s assignment '{title}' asks for each result of this assignment.", vars)}
            </Text>
            {allowed ? (
                <Button label={t('cowork_task.pass.stop_sending', 'Stop sending it')} size="sm" variant="ghost" disabled={busy} onPress={() => actions.withdraw.mutate({ deskId, followerId: member.scheduleId })} testID={`cowork-desk-withdraw-${member.scheduleId}`} />
            ) : (
                <Button label={t('cowork_task.pass.send', 'Send each result')} size="sm" disabled={busy} onPress={() => actions.allow.mutate({ deskId, followerId: member.scheduleId })} testID={`cowork-desk-allow-${member.scheduleId}`} />
            )}
        </Card>
    );
}

function OnDesk({ id, desk, actions }: { id: string; desk: ItemDesk; actions: Actions }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const confirm = useConfirm();
    const view = useDeskView(desk.id);
    const followers = followersOf(view.data, id);
    const roles = view.data?.roles ?? [];
    const choose = (deskRole: string | null) => {
        if (deskRole !== desk.deskRole) actions.chooseRole.mutate({ deskId: desk.id, deskRole });
    };
    const askLeave = async () => {
        const ok = await confirm({
            title: t('cowork_desks.leave', 'Take it off the desk'),
            message: t('mobile.cowork.desk.leave_message', 'It leaves the desk “{desk}”. Colleagues’ assignments no longer get its results.', { desk: desk.name }),
            confirmLabel: t('cowork_desks.leave', 'Take it off the desk'),
            tone: 'destructive',
        });
        if (ok) actions.leave.mutate(desk.id);
    };
    return (
        <View style={styles.root}>
            {followers.length > 0 ? (
                followers.map((m) => <Follower key={m.scheduleId} deskId={desk.id} member={m} actions={actions} />)
            ) : (
                <Text variant="body" tone="secondary">
                    {t('cowork_task.pass.none', "On the desk '{desk}'. No colleague's assignment starts after this one yet.", { desk: desk.name })}
                </Text>
            )}
            {followers.length > 0 ? (
                <Text variant="caption" tone="tertiary">
                    {t('cowork_task.pass.only_result', 'Only the result is sent, never access to your apps. You allow each colleague once.')}
                </Text>
            ) : null}
            {roles.length > 0 ? (
                <View testID="cowork-desk-roles">
                    <Text variant="label" tone="tertiary">
                        {t('cowork_desks.decides', 'Who decides its questions')}
                    </Text>
                    <OptionRow label={t('cowork_desks.decides_as_before', 'As without the desk')} selected={!desk.deskRole} disabled={actions.chooseRole.isPending} onPress={() => choose(null)} testID="cowork-desk-role-none" />
                    {roles.map((role) => (
                        <OptionRow key={role} label={role} selected={desk.deskRole === role} disabled={actions.chooseRole.isPending} onPress={() => choose(role)} testID={`cowork-desk-role-${role}`} />
                    ))}
                </View>
            ) : null}
            <Button label={t('cowork_desks.leave', 'Take it off the desk')} size="sm" variant="ghost" loading={actions.leave.isPending} onPress={() => void askLeave()} testID="cowork-desk-leave" />
        </View>
    );
}

export function DeskSection({ id, title }: { id: string; title: string }) {
    const t = useTranslation();
    const { toast } = useToast();
    const desk = useItemDesk(id);
    const actions = useDeskActions(id, (error) => toast(describeError(error).message, 'error'));
    const found = desk.data;
    if (!found) return null;
    return (
        <Section title={t('cowork_desks.heading', 'Work on this together')}>
            {found.accepted ? <OnDesk id={id} desk={found} actions={actions} /> : <Invitation desk={found} title={title} actions={actions} />}
        </Section>
    );
}
