import { useId } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { messageOf } from '@/utils/caughtError';
import { useVisualDefinition } from '../editor/componentUpdates';
import type { GoLiveApi, GoLivePolicy, GoLiveView } from './goLiveApi';

const POLICIES: GoLivePolicy[] = ['off', 'warn', 'block'];

function policyWord(t: TranslateFn, p: GoLivePolicy): string {
    if (p === 'off') return t('studio_tests.golive_policy_off', 'Off');
    if (p === 'warn') return t('studio_tests.golive_policy_warn', 'Warn');
    return t('studio_tests.golive_policy_block', 'Block');
}

/** What a choice of the policy means, in one sentence. */
function policySentence(t: TranslateFn, p: GoLivePolicy | null, inForce: GoLivePolicy, visual: boolean): string {
    if (visual && p === 'off') return t('studio_component_ui.policy_off', 'Tests are off. Changes to access, removed parts and component readiness are still checked.');
    if (p === 'off') return t('studio_tests.golive_policy_off_desc', 'No tests run before publishing. Access changes, removed parts and the code build are still checked.');
    if (p === 'warn') return t('studio_tests.golive_policy_warn_desc', 'Every test runs before publishing; a failing test needs your acknowledgement.');
    if (p === 'block') return t('studio_tests.golive_policy_block_desc', 'Every test runs before publishing, and a second person acknowledges what the check finds.');
    return t('studio_tests.golive_policy_default_desc', 'What your organisation sets for every app. Now: {policy}.', { policy: policyWord(t, inForce) });
}

/** The app's own policy, under "Settings": default or a word a person picks, each with one sentence. */
export default function PolicySettings({ appId, view, api, onSaved }: { appId: string; view: GoLiveView; api: GoLiveApi; onSaved: () => void }) {
    const { t } = useTranslation();
    const visual = !!useVisualDefinition();
    const { client } = useOptionalQueryClient();
    const name = useId();
    const save = useMutation({
        mutationFn: (p: GoLivePolicy | null) => api.setPolicy(appId, p),
        onSuccess: onSaved,
        onError: (err) => toast.error(messageOf(err, t('studio_tests.golive_policy_failed', 'The policy could not be saved.'))),
    }, client);
    const choices: Array<GoLivePolicy | null> = [null, ...POLICIES];
    return (
        <details className="text-xs text-[var(--text-secondary)]" data-testid="golive-settings">
            <summary className="cursor-pointer select-none">{t('studio_tests.golive_settings', 'Settings')}</summary>
            <fieldset className="mt-2 flex flex-col gap-2" disabled={save.isPending}>
                <legend className="mb-1 font-medium text-[var(--text-primary)]">{t('studio_tests.golive_policy_label', 'Check policy')}</legend>
                {choices.map((p) => (
                    <label key={p ?? 'default'} className="flex cursor-pointer items-start gap-2">
                        <input type="radio" name={name} className="mt-0.5 accent-[var(--accent-primary)]" checked={(view.policy.appPolicy ?? null) === p} onChange={() => save.mutate(p)} />
                        <span>
                            <span className="font-medium text-[var(--text-primary)]">{p ? policyWord(t, p) : t('studio_tests.golive_policy_default', 'Default')}</span>
                            {' · '}
                            {policySentence(t, p, view.policy.policy, visual)}
                        </span>
                    </label>
                ))}
            </fieldset>
        </details>
    );
}
