/**
 * "People" on a task's screen: Share (with whom it is shared, by name) and Give this assignment away, each opening its
 * sheet. Once given away the task is no longer the owner's, so the screen goes back.
 */

import { useRouter } from 'expo-router';
import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { Card, Divider, Icon, Section, SettingRow, useToast, type IconName } from '@/shared/ui';

import { GiveAwaySheet } from './GiveAwaySheet';
import { SharesSheet } from './SharesSheet';
import { useShares } from '../hooks/people';
import { sharedWithLine } from '../model/people';

export function PeopleSection({ id, title }: { id: string; title: string }) {
    const t = useTranslation();
    const theme = useTheme();
    const router = useRouter();
    const { toast } = useToast();
    const shares = useShares(id);
    const [open, setOpen] = useState<'share' | 'give' | null>(null);
    const icon = (name: IconName) => <Icon name={name} size={18} color={theme.colors.textMuted} />;
    const close = () => setOpen(null);
    return (
        <Section title={t('cowork_task.people.heading', 'People')}>
            <Card padded={false}>
                <SettingRow
                    label={t('cowork_task.more.share', 'Share')}
                    value={(shares.data && sharedWithLine(shares.data)) ?? t('cowork_task.share.none', 'Not shared')}
                    icon={icon('Users')}
                    onPress={() => setOpen('share')}
                    testID="cowork-people-share"
                />
                <Divider inset={theme.spacing.lg} />
                <SettingRow label={t('cowork_task.people.give', 'Give this assignment away')} icon={icon('UserPlus')} onPress={() => setOpen('give')} testID="cowork-people-give" />
            </Card>
            <SharesSheet id={id} visible={open === 'share'} onClose={close} />
            <GiveAwaySheet
                id={id}
                title={title}
                visible={open === 'give'}
                onClose={close}
                onGone={() => {
                    close();
                    toast(t('mobile.cowork.give.done', 'Handed over. It is no longer in your list.'));
                    router.back();
                }}
            />
        </Section>
    );
}
