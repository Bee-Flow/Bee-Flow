// Connect a self-hosted runtime: scan the usual local addresses (one click and
// no typing in the common case) or add one by hand, tested before it is saved.

import { useState } from 'react';
import AddRuntimeForm from '../ProviderCards/local/AddRuntimeForm';
import { ProviderStatusPill } from '../ProviderCards/shared/ProviderCardShell';
import type { ProviderPaneProps } from './types';
import Section from '@/components/shared/Section';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { detectRuntimes, connectRuntime } from '@/api/localRuntimeApi';
import type { ConnectRequest, DetectResult, RuntimeInfo } from '@/api/runtimeTypes';
import { useTranslation } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';

interface AddRuntimePaneProps extends ProviderPaneProps {
    runtimes: RuntimeInfo[];
    unsupported: string | null;
    /** How many runtimes are connected already. */
    connectedCount: number;
    /** Read the connected runtimes (and the models) again. */
    onChanged: () => void;
}

interface DetectedRuntimesProps {
    detected: DetectResult;
    saving: boolean;
    onConnect: (request: ConnectRequest) => void;
}

/** What the scan found, each with a Connect button. */
function DetectedRuntimes({ detected, saving, onConnect }: DetectedRuntimesProps) {
    const { t } = useTranslation();
    return (
        <div className="space-y-2">
            {detected.found.length === 0 ? (
                <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_ai_config.local_none_found', 'Nothing found on the {count} usual addresses. Start a runtime (for example ollama serve) and scan again, or add its address manually. If Bee Flow itself runs in Docker, the runtime has to be reachable from inside that container: use host.docker.internal rather than localhost.', { count: detected.probed })}
                </p>
            ) : detected.found.map(f => (
                <div key={f.url} className="flex flex-wrap items-center gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-3">
                    <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>{f.label}</span>
                    <span className={cx('font-mono text-[var(--ui-text-muted)]', TEXT_SM)}>{f.url}</span>
                    <ProviderStatusPill tone="info">{f.modelCount === 1 ? t('admin_ai_config.model_count_one', '1 model') : t('admin_ai_config.model_count_other', '{count} models', { count: f.modelCount })}</ProviderStatusPill>
                    <div className="flex-1" />
                    {f.alreadyConfigured ? (
                        <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_ai_config.local_already', 'Already connected')}</span>
                    ) : (
                        <Button
                            variant="secondary"
                            size="sm"
                            disabled={saving}
                            onClick={() => onConnect({ type: f.type, name: f.label, url: f.url, apiKey: '' })}
                        >
                            {t('admin_ai_config.local_connect', 'Connect')}
                        </Button>
                    )}
                </div>
            ))}
        </div>
    );
}

export default function AddRuntimePane({ runtimes, unsupported, connectedCount, onMessage, onChanged }: AddRuntimePaneProps) {
    const { t } = useTranslation();
    const [showAdd, setShowAdd] = useState(false);
    const [saving, setSaving] = useState(false);
    const [detecting, setDetecting] = useState(false);
    const [detected, setDetected] = useState<DetectResult | null>(null);

    const handleConnect = async ({ type, name, url, apiKey }: ConnectRequest) => {
        setSaving(true);
        const result = await connectRuntime({ type, name, url, apiKey });
        if (result.ok) {
            onMessage?.({ type: 'success', text: t('admin_ai_config.local_connected_msg', '{name} connected. Its models are now selectable under Chat Models.', { name }) });
            setShowAdd(false);
            // Reflect it at once in the detect list, so the row does not keep
            // offering Connect for something already connected.
            setDetected(d => d ? { ...d, found: d.found.map(f => (f.url === url ? { ...f, alreadyConfigured: true } : f)) } : d);
            onChanged();
        } else {
            onMessage?.({ type: 'error', text: result.error });
        }
        setSaving(false);
    };

    const handleDetect = async () => {
        setDetecting(true);
        setDetected(null);
        try {
            setDetected(await detectRuntimes());
        } catch (e) {
            onMessage?.({ type: 'error', text: messageOf(e, '') });
            setDetected({ found: [], probed: 0 });
        }
        setDetecting(false);
    };

    return (
        <Section
            title={t('admin_ai_config.local_add_title', 'Connect a local runtime')}
            description={t('admin_ai_config.local_subtitle', 'Ollama, vLLM, llama.cpp, LM Studio and other OpenAI-compatible runtimes: nothing leaves your infrastructure, and there is no per-token cost')}
        >
            <div className="space-y-4">
                {unsupported ? (
                    <p className={cx('rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {unsupported}
                    </p>
                ) : (
                    <div className="flex flex-wrap gap-2">
                        <Button variant="primary" disabled={detecting} onClick={handleDetect}>
                            {detecting ? t('admin_ai_config.local_scanning', 'Scanning…') : t('admin_ai_config.local_find', 'Find running runtimes')}
                        </Button>
                        <Button variant="secondary" onClick={() => setShowAdd(s => !s)}>
                            {showAdd ? t('admin_ai_config.cancel', 'Cancel') : t('admin_ai_config.local_add_manual', '+ Add manually')}
                        </Button>
                    </div>
                )}

                {detected && <DetectedRuntimes detected={detected} saving={saving} onConnect={handleConnect} />}

                {showAdd && <AddRuntimeForm runtimes={runtimes} saving={saving} onConnect={handleConnect} />}

                {!showAdd && !detected && !unsupported && connectedCount === 0 && (
                    <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('admin_ai_config.local_empty', 'Nothing connected yet. Models served this way run on your own hardware and are billed at €0: connect a runtime here, then assign its models to tiers under Chat Models.')}
                    </p>
                )}
            </div>
        </Section>
    );
}
