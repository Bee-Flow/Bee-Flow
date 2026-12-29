// The providers section: a list of providers on the left, the detail of the
// selected one on the right (the App Studio connectors layout). The selection
// lives in the URL (admin/ai-config/providers/<id>), so a deep link and the Back
// button work; with none in the URL the first connected provider is shown, and
// when nothing is connected yet a picker asks which one to connect first.
// Reranking (it had a pane here) is set up under Search & retrieval.

import { useMemo } from 'react';
import AddRuntimePane from './AddRuntimePane';
import LocalRuntimePane from './LocalRuntimePane';
import ProviderDetail from './ProviderDetail';
import ProviderList from './ProviderList';
import { ADD_LOCAL_ID, PROVIDER_REGISTRY, findProvider, localPaneId, resolveSelection } from './providerRegistry';
import type { ProviderEntry } from './providerRegistry';
import type { ProviderPaneProps } from './types';
import { useLocalRuntimes } from './useLocalRuntimes';
import { useSelectNewRuntime } from './useSelectNewRuntime';
import type { ModelRow } from './useAiProviderModels';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { DetailLayout } from '@/components/shared/DetailList';
import { useAiConfigQuery } from '@/api/queries/aiConfigRead';
import { disconnectRuntime } from '@/api/localRuntimeApi';
import { useTranslation } from '@/hooks/useTranslation';

interface ProvidersSectionProps extends ProviderPaneProps {
    /** The provider pane id from the URL, if any. */
    selectedId?: string;
    onSelect: (id: string) => void;
    allModels: ModelRow[];
    loadingModels: boolean;
    /** Read the provider list and the models again. */
    onProvidersChanged: () => void;
}

function PickerCards({ entries, onSelect }: { entries: ProviderEntry[]; onSelect: (id: string) => void }) {
    return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {entries.map(e => (
                <button
                    key={e.id}
                    type="button"
                    onClick={() => onSelect(e.id)}
                    className={cx('flex items-center rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3 text-left transition-colors hover:border-[var(--ui-border-strong)] hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
                >
                    <span className={cx('flex items-center gap-2 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                        <span aria-hidden="true" className={`flex size-6 items-center justify-center rounded-[var(--ui-radius-sm)] text-sm ${e.iconClass}`}>{e.icon}</span>
                        {e.name}
                    </span>
                </button>
            ))}
        </div>
    );
}

/** Nothing connected yet and nothing chosen: ask which provider to connect first. */
function ProviderPicker({ onSelect }: { onSelect: (id: string) => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-3">
            <div>
                <h2 className="m-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">{t('admin_ai_config.pick_title', 'Pick a provider to connect')}</h2>
                <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('ai_model_setup.pick_hint_language', 'Add an API key and its models become available under Models.')}</p>
            </div>
            <PickerCards entries={PROVIDER_REGISTRY.filter(e => e.group === 'language')} onSelect={onSelect} />
            <p className={cx('m-0 mt-3 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('ai_model_setup.pick_hint_media', 'Speech & media providers add voices, music and sound effects; they offer no models for chats.')}</p>
            <PickerCards entries={PROVIDER_REGISTRY.filter(e => e.group === 'media')} onSelect={onSelect} />
        </div>
    );
}

export default function ProvidersSection({ selectedId: urlId, onSelect, allModels, loadingModels, onProvidersChanged, onMessage }: ProvidersSectionProps) {
    const { t } = useTranslation();
    const config = useAiConfigQuery().data?.config ?? null;
    const local = useLocalRuntimes();

    const connectedIds = useMemo(
        () => new Set(PROVIDER_REGISTRY.filter(e => e.isConnected(config)).map(e => e.id)),
        [config],
    );
    const modelCounts = useMemo(() => {
        const counts: Record<string, number> = {};
        for (const e of PROVIDER_REGISTRY) counts[e.id] = allModels.filter(m => m.providerName === e.name).length;
        for (const p of local.localProviders) counts[localPaneId(p.id)] = allModels.filter(m => m.providerId === p.id).length;
        return counts;
    }, [allModels, local.localProviders]);

    const { selectedId, localProvider } = resolveSelection(urlId, local.localProviders, connectedIds);

    const watchForNewRuntime = useSelectNewRuntime(local.localProviders, onSelect);
    const changed = () => {
        void local.reload();
        onProvidersChanged();
    };

    const handleRemove = async (id: string) => {
        const { ok } = await disconnectRuntime(id);
        onMessage?.(ok
            ? { type: 'success', text: t('admin_ai_config.local_disconnected', 'Runtime disconnected') }
            : { type: 'error', text: t('admin_ai_config.local_disconnect_failed', 'Failed to disconnect the runtime') });
        if (ok) changed();
    };

    let detail: React.ReactNode;
    const entry = findProvider(selectedId);
    if (entry) {
        detail = <ProviderDetail entry={entry} config={config} allModels={allModels} loadingModels={loadingModels} onMessage={onMessage} onChanged={onProvidersChanged} />;
    } else if (selectedId === ADD_LOCAL_ID) {
        detail = <AddRuntimePane runtimes={local.runtimes} unsupported={local.unsupported} connectedCount={local.localProviders.length} onMessage={onMessage} onChanged={() => { watchForNewRuntime(); changed(); }} />;
    } else if (localProvider) {
        detail = (
            <LocalRuntimePane
                provider={localProvider}
                runtime={local.runtimes.find(r => r.type === localProvider.type) || {}}
                starterModels={local.starterModels}
                allModels={allModels}
                loadingModels={loadingModels}
                onMessage={onMessage}
                onChanged={changed}
                onRemove={handleRemove}
            />
        );
    } else {
        detail = <ProviderPicker onSelect={onSelect} />;
    }

    return (
        <DetailLayout
            list={(<ProviderList
                entries={PROVIDER_REGISTRY}
                connectedIds={connectedIds}
                modelCounts={modelCounts}
                localProviders={local.localProviders}
                selectedId={selectedId}
                onSelect={onSelect}
            />)}
        >
            {detail}
        </DetailLayout>
    );
}
