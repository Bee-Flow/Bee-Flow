import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { Banner, Button, Group, OptionRow, SettingRow, Sheet, ToggleRow } from '@/shared/ui';

import { toggleId } from '../model/fields';
import { collectionsFor } from '../model/safeguards';
import type { ShieldDoc, ShieldFields } from '../model/types';

interface Props {
    doc: ShieldDoc;
    fields: ShieldFields;
    set: (changes: Partial<ShieldFields>) => void;
}

function CollectionList({ doc, fields, set }: Props) {
    const t = useTranslation();
    const collections = collectionsFor(doc, fields.collectionIds);
    if (!collections.length) return <Banner tone="info">{t('privacy_compliance.no_rules', 'No pattern collections have been configured on this server.')}</Banner>;
    return (
        <Group title={t('privacy_compliance.rule_sets', 'Pattern collections')}>
            {collections.map(({ id, name, invalid }) => {
                const selected = fields.collectionIds.includes(id);
                return (
                    <ToggleRow
                        key={id}
                        testID={`collection-${id}`}
                        label={name ?? t('privacy_compliance.rule_missing', 'Unavailable collection')}
                        description={invalid ? t('privacy_compliance.rule_invalid', 'A collection or a rule has changed. Remove it or have it repaired before activating this policy.') : undefined}
                        disabled={invalid && !selected}
                        value={selected}
                        onValueChange={(on) => set({ collectionIds: toggleId(fields.collectionIds, id, on) })}
                    />
                );
            })}
        </Group>
    );
}

export function PatternSettings({ doc, fields, set }: Props) {
    const t = useTranslation();
    const [open, setOpen] = useState(false);
    const close = () => setOpen(false);
    const title = t('privacy_compliance.pattern_title', 'Pattern rules');
    const scope = fields.scope;
    return (
        <>
            <Group>
                <SettingRow label={title} value={t('privacy_compliance.search_count', '{n} selected', { n: fields.collectionIds.length })} onPress={() => setOpen(true)} testID="open-patterns" />
            </Group>
            <Sheet visible={open} onClose={close} title={title} tall
                footer={<Button label={t('common.close', 'Close')} onPress={close} fullWidth />}>
                <Group title={t('privacy_compliance.pattern_direction', 'Which messages to check')} footer={t('privacy_compliance.pattern_hint', 'These choices also control AI checks in automations. Individual agent rules can still run.')}>
                    <ToggleRow label={t('privacy_compliance.incoming', 'Messages to the AI')} value={scope.userInput} onValueChange={(userInput) => set({ scope: { ...scope, userInput } })} testID="pattern-user" />
                    <ToggleRow label={t('privacy_compliance.outgoing', 'Replies from the AI')} value={scope.agentOutput} onValueChange={(agentOutput) => set({ scope: { ...scope, agentOutput } })} testID="pattern-agent" />
                </Group>
                <CollectionList doc={doc} fields={fields} set={set} />
                <Group title={t('privacy_compliance.match_action', 'When a pattern matches')}>
                    <OptionRow label={t('privacy_compliance.match_block', 'Block the message')} selected={fields.action === 'delete'} onPress={() => set({ action: 'delete' })} testID="pattern-block" />
                    <OptionRow label={t('privacy_compliance.match_redact', 'Hide matching text')} selected={fields.action === 'redact'} onPress={() => set({ action: 'redact' })} testID="pattern-redact" />
                </Group>
            </Sheet>
        </>
    );
}
