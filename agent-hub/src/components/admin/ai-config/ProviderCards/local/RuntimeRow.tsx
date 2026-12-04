// One connected self-hosted runtime: its address, a connection test, the
// model-download panel (Ollama only) and the download progress bar.

import React, { useState } from 'react';
import { TIER_LABELS, testRuntime, pullModel } from '@/api/localRuntimeApi';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import ProbeResult from './ProbeResult';
import type { ProbeData, RuntimeInfo, RuntimeProvider, StarterModel, PullProgress } from '@/api/runtimeTypes';
import DeleteConfirmButtons from '../shared/DeleteConfirmButtons';
import type { ProviderMessage } from '@/hooks/useProviderConfig';
import { useTranslation } from '@/hooks/useTranslation';
import { ProviderStatusPill } from '../shared/ProviderCardShell';

interface PullState {
    model: string;
    status: string;
    pct: number | null;
    error: string | null | undefined;
}

interface RuntimeRowProps {
    provider: RuntimeProvider;
    runtime: RuntimeInfo;
    starterModels: StarterModel[];
    onMessage?: (message: ProviderMessage) => void;
    onChanged?: () => void;
    onRemove: (id: string) => void;
}

const RuntimeRow = ({ provider, runtime, starterModels, onMessage, onChanged, onRemove }: RuntimeRowProps) => {
    const { t } = useTranslation();
    const [probe, setProbe] = useState<ProbeData | null>(null);
    const [testing, setTesting] = useState(false);
    const [pullOpen, setPullOpen] = useState(false);
    const [pullInput, setPullInput] = useState('');
    const [pull, setPull] = useState<PullState | null>(null);   // { model, status, pct, error }

    // Providers created from an env var are recreated on restart, so deleting
    // one in the UI is not the way to turn it off — say so rather than letting
    // it reappear unexplained.
    const isEnvManaged = provider.id.endsWith('-env');
    const downloading = !!pull && !pull.error && pull.status !== 'done';

    const runTest = async () => {
        setTesting(true);
        setProbe(await testRuntime({ type: provider.type, url: provider.url }));
        setTesting(false);
    };

    const download = async (model: string) => {
        if (!model?.trim()) return;
        const name = model.trim();
        setPull({ model: name, status: 'starting…', pct: 0, error: null });
        const result = await pullModel(provider.id, name, ({ status, pct }: PullProgress) => {
            setPull({ model: name, status, pct, error: null });
        });
        if (result.ok) {
            setPull({ model: name, status: 'done', pct: 100, error: null });
            onMessage?.({ type: 'success', text: t('admin_ai_config.row_downloaded', '{name} downloaded: assign it to a tier under Chat Models.', { name }) });
            onChanged?.();
        } else {
            setPull({ model: name, status: 'failed', pct: null, error: result.error });
        }
    };

    return (
        <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-4">
            <div className="flex items-center gap-2 flex-wrap">
                <span className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{provider.name}</span>
                <ProviderStatusPill tone="info">{runtime.label || provider.type}</ProviderStatusPill>
                {isEnvManaged && <ProviderStatusPill tone="warning">{t('admin_ai_config.row_from_env', 'from environment')}</ProviderStatusPill>}
                <span className={cx('truncate font-mono text-[var(--ui-text-muted)]', TEXT_SM)}>{provider.url}</span>
                <div className="flex-1" />
                <Button variant="ghost" size="sm" disabled={testing} onClick={runTest}>
                    {testing ? t('admin_ai_config.testing', 'Testing…') : t('admin_ai_config.row_test', 'Test')}
                </Button>
                {runtime.canPull && (
                    <Button variant="ghost" size="sm" onClick={() => { setPullOpen(o => !o); setPullInput(''); }}>
                        {pullOpen ? t('admin_ai_config.close', 'Close') : t('admin_ai_config.row_add_model', 'Add model')}
                    </Button>
                )}
                <DeleteConfirmButtons
                    title={t('admin_ai_config.row_disconnect', 'Disconnect this runtime')}
                    onConfirm={() => onRemove(provider.id)}
                />
            </div>

            {isEnvManaged && (
                <p className={cx('mt-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_ai_config.row_env_hint', 'Declared by an environment variable, so it is recreated on restart. Remove the variable to disconnect it permanently.')}
                </p>
            )}

            <ProbeResult result={probe} />

            {pullOpen && (
                <div className="mt-4 border-t border-[var(--ui-border)] pt-4">
                    <p className={cx('mb-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('admin_ai_config.row_pick_hint', 'Pick a starter model, or enter any tag from the Ollama library.')}
                    </p>
                    <div className="mb-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                        {starterModels.map(m => (
                            <button
                                key={m.model}
                                onClick={() => download(m.model)}
                                disabled={downloading}
                                type="button"
                                className={cx('rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2 text-left transition-colors hover:bg-[var(--ui-bg-hover)] disabled:opacity-50', TEXT_SM, FOCUS_RING)}
                            >
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-medium text-[var(--ui-text)]">{m.label}</span>
                                    {m.tier && <ProviderStatusPill tone="info">{TIER_LABELS[m.tier] || m.tier}</ProviderStatusPill>}
                                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{m.vram}</span>
                                </div>
                                <div className="text-[var(--ui-text-muted)]">{m.note}</div>
                            </button>
                        ))}
                    </div>
                    <div className="flex gap-2">
                        <TextField
                            type="text"
                            value={pullInput}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPullInput(e.target.value)}
                            placeholder={t('admin_ai_config.row_tag_placeholder', 'e.g. qwen3:14b or hf.co/unsloth/gpt-oss-20b-GGUF:Q4_K_M')}
                            className="min-w-0 flex-1"
                        />
                        <Button variant="primary" disabled={!pullInput.trim() || downloading} onClick={() => download(pullInput)}>
                            {t('admin_ai_config.download', 'Download')}
                        </Button>
                    </div>
                </div>
            )}

            {pull && (
                <div className="mt-2">
                    <div className={cx('flex items-center justify-between gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        <span className="truncate">{pull.model}: {pull.error || pull.status}</span>
                        {pull.pct !== null && <span>{pull.pct}%</span>}
                    </div>
                    {pull.pct !== null && !pull.error && (
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--ui-bg-subtle)]">
                            <div
                                className="h-full rounded-full bg-[var(--ui-accent)] transition-all"
                                style={{ width: `${pull.pct}%` }}
                            />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default RuntimeRow;
