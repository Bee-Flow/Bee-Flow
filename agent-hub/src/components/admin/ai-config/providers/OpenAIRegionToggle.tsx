import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ProviderPaneProps } from './types';
import { Switch } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { aiProvidersKey, useAiProvidersQuery } from '@/api/queries/adminConfigReads';
import { useTranslation } from '@/hooks/useTranslation';
import { RefusedError, errorBody } from '@/api/mutate';
import { apiRequest } from '@/api/typedRequest';

const EU_HOST = 'eu.api.openai.com';

/** The openai row of GET /ai/providers. */
interface OpenAIProvider {
    id?: string | number;
    type?: string;
    url?: string;
}

/**
 * Where OpenAI runs the inference.
 *
 * OpenAI's default domain processes prompts in the US; the regional endpoint
 * keeps them in the EU. It is off by default: it costs 10% more on models
 * released since March 2026, and switching it on is a decision an org makes
 * deliberately, not a default we pick for them.
 *
 * Deliberately worded as "processing in the EU", not as a privacy guarantee:
 * the setting changes WHERE inference happens, not WHAT gets sent. What leaves
 * the product is still the Privacy Shield's job.
 */
export default function OpenAIRegionToggle({ onMessage }: ProviderPaneProps) {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const providers = useAiProvidersQuery<OpenAIProvider>().data;
    const provider = providers?.find(p => p.type === 'openai') || null;
    const [saving, setSaving] = useState(false);
    const titleId = useId();

    if (!provider) return null;

    const isEU = String(provider.url || '').includes(EU_HOST);

    const toggle = async () => {
        if (saving) return;
        setSaving(true);
        try {
            let res: Response | undefined;
            try {
                res = await apiRequest('PUT /ai/providers/{id}/region', { params: { id: String(provider.id) }, body: { region: isEU ? 'default' : 'eu' } });
            } catch (apiErr) {
                if (!(apiErr instanceof RefusedError)) throw apiErr;
                const err = errorBody(apiErr) ?? {};
                onMessage?.({ type: 'error', text: err.error || t('admin_ai_config.openai_region_failed', 'Failed to change the processing region') });
            }
            if (res) {
                const data = await res.json();
                queryClient.setQueryData<OpenAIProvider[] | null>(aiProvidersKey, (all) => (all || []).map(p => (p.id === provider.id ? { ...p, url: data.url } : p)));
                onMessage?.({
                    type: 'success',
                    text: data.region === 'eu'
                        ? t('admin_ai_config.openai_eu_on', 'OpenAI requests now run in the EU')
                        : t('admin_ai_config.openai_eu_off', 'OpenAI requests now use the default endpoint'),
                });
            }
        } catch {
            onMessage?.({ type: 'error', text: t('admin_ai_config.openai_region_failed', 'Failed to change the processing region') });
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="mt-4 border-t border-[var(--ui-border)] pt-4">
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <p id={titleId} className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>{t('admin_ai_config.openai_eu_title', 'Process in the EU')}</p>
                    <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {isEU
                            ? t('admin_ai_config.openai_eu_hint_on', 'Requests go to eu.api.openai.com: inference runs inside the EU. Models released since March 2026 cost 10% more on this endpoint.')
                            : t('admin_ai_config.openai_eu_hint_off', 'Requests go to the default endpoint, where inference runs in the US. Turn this on to keep processing inside the EU (10% surcharge on newer models).')}
                    </p>
                </div>
                <Switch checked={isEU} onChange={() => { void toggle(); }} disabled={saving} aria-labelledby={titleId} />
            </div>
            <p className={cx('m-0 mt-2 text-[var(--ui-text-subtle)]', TEXT_SM)}>
                {t('admin_ai_config.openai_eu_note', 'This changes where the model runs, not what is sent to it: the Privacy Shield still decides that.')}
            </p>
        </div>
    );
}
