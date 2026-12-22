/**
 * "How does this organisation stand right now?" — the master switch, the
 * banners, the derived posture and who last saved the policy.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { absoluteDate } from '@/shared/lib/display';
import { Banner, Button, Group, GroupedScroll, NoteRow, Text, ToggleRow } from '@/shared/ui';

import { PostureGroup } from './PostureGroup';
import { ShieldBanners } from './ShieldBanners';
import type { Posture, PostureTab } from '../model/posture';
import type { GuardStatus, ShieldDoc, ShieldFields } from '../model/types';

export function OverviewPane({
    doc,
    fields,
    guard,
    posture,
    set,
    onGoTo,
    discardDraft,
}: {
    doc: ShieldDoc;
    fields: ShieldFields;
    guard: GuardStatus | null | undefined;
    posture: Posture;
    set: (changes: Partial<ShieldFields>) => void;
    onGoTo: (tab: PostureTab) => void;
    discardDraft?: () => void;
}) {
    const t = useTranslation();
    return (
        <GroupedScroll>
            {'revision' in doc.raw ? (
                <Banner tone="info" action={doc.raw.hasDraft === true && !doc.raw.enabled && discardDraft ? (
                    <Button label={t('privacy_compliance.discard_draft', 'Discard draft')} size="sm" variant="ghost" onPress={discardDraft} />
                ) : undefined}>
                    {doc.raw.enabled === true ? t('privacy_compliance.policy_on', 'Privacy Shield is on. Changes take effect after confirmation.')
                        : doc.raw.hasDraft === true ? t('privacy_compliance.policy_draft', 'Privacy Shield is off. You are viewing the saved draft.')
                            : t('privacy_compliance.policy_off', 'Privacy Shield is off. Changes are saved as a draft until you turn it on.')}
                </Banner>
            ) : null}
            <ShieldBanners doc={doc} guard={guard} />
            <Group>
                <ToggleRow
                    label={t('admin.shield_enable', 'Protect personal data')}
                    description={t('privacy_compliance.policy_scope', 'This policy applies to chats and agents in this organisation. Personal and platform rules may still apply when it is off.')}
                    value={fields.enabled}
                    onValueChange={(enabled) => set({ enabled })}
                    testID="shield-enabled"
                />
            </Group>
            <PostureGroup posture={posture} onGoTo={onGoTo} />
            <Group>
                <NoteRow>
                    <Text variant="caption" tone="secondary">
                        {t('admin.shield_how_it_works_desc', 'These rules run first, before any rules set on an individual agent. An agent can be stricter, never looser — if the two disagree, the stricter one wins.')}
                    </Text>
                </NoteRow>
                {doc.updatedAt ? (
                    <NoteRow>
                        <Text variant="caption" tone="tertiary">
                            {t('mobile.orgShield.last_saved', 'Last saved {when} by {who}', {
                                when: absoluteDate(doc.updatedAt),
                                who: doc.updatedBy ?? '—',
                            })}
                        </Text>
                    </NoteRow>
                ) : null}
            </Group>
        </GroupedScroll>
    );
}
