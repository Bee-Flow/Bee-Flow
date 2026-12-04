/** "Add to agent": your own agents, one tap attaches the skill to the agent's draft. */

import React from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { ListRow, Sheet, Text, useToast } from '@/shared/ui';

import { useAttachSkill, useOwnAgents } from '../hooks/store';

export function AddToAgentSheet({
    skill,
    userId,
    onClose,
}: {
    skill: { id: string; name: string } | null;
    userId: string;
    onClose: () => void;
}) {
    const t = useTranslation();
    const { toast } = useToast();
    const agents = useOwnAgents(userId, skill !== null);
    const attach = useAttachSkill();
    const rows = agents.data ?? [];

    const pick = (agentId: string, agentName: string) => {
        if (!skill) return;
        attach.mutate(
            { agentId, skillId: skill.id },
            {
                onSuccess: ({ result, published }) => {
                    if (result === 'already') toast(t('skillStore.attach_already', '{agent} already uses {skill}.', { agent: agentName, skill: skill.name }), 'neutral');
                    else if (result === 'not_editable') toast(t('skillStore.attach_not_editable', 'You cannot change {agent}.', { agent: agentName }), 'error');
                    else if (published) toast(t('skillStore.attach_done_published', 'Added to {agent}. Publish the agent again so its users get the skill too.', { agent: agentName }), 'success');
                    else toast(t('skillStore.attach_done', 'Added to {agent}.', { agent: agentName }), 'success');
                    onClose();
                },
                onError: (e) => toast(describeError(e).message || t('skillStore.attach_failed', 'Could not add the skill to {agent}.', { agent: agentName }), 'error'),
            },
        );
    };

    return (
        <Sheet visible={skill !== null} onClose={onClose} title={t('skillStore.attach', 'Add to agent')}>
            {agents.isLoading ? <Text tone="tertiary">{t('skillStore.agents_loading', 'Loading your agents…')}</Text> : null}
            {agents.isError ? <Text tone="warning">{t('skillStore.agents_failed', 'Your agents could not be read.')}</Text> : null}
            {agents.isSuccess && rows.length === 0 ? <Text tone="tertiary">{t('skillStore.agents_none', 'You have no agents of your own yet.')}</Text> : null}
            {rows.map((a) => (
                <ListRow key={a.id} title={a.name} disabled={attach.isPending} onPress={() => pick(a.id, a.name)} />
            ))}
        </Sheet>
    );
}
