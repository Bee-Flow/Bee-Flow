// Manual "connect a runtime" form: runtime type, display name, address and an
// optional API key (vLLM and llama.cpp can be started with --api-key; Ollama
// and LM Studio have none). Test before connecting, so a typo is caught here
// rather than as an empty model list two screens later.

import React, { useState } from 'react';
import { testRuntime } from '@/api/localRuntimeApi';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';
import ProbeResult from './ProbeResult';
import type { RuntimeInfo, ProbeData, ConnectRequest } from '@/api/runtimeTypes';
import { useTranslation } from '@/hooks/useTranslation';

interface AddRuntimeFormProps {
    runtimes: RuntimeInfo[];
    saving: boolean;
    onConnect: (request: ConnectRequest) => void;
}

const AddRuntimeForm = ({ runtimes, saving, onConnect }: AddRuntimeFormProps) => {
    const { t } = useTranslation();
    const first = runtimes[0] || {};
    const [form, setForm] = useState({
        type: first.type || 'ollama',
        name: first.label || '',
        url: first.defaultUrl || '',
        apiKey: '',
    });
    const [probe, setProbe] = useState<ProbeData | null>(null);
    const [testing, setTesting] = useState(false);

    const runtimeFor = (type: string | undefined) => runtimes.find((r: RuntimeInfo) => r.type === type) || {};
    const current = runtimeFor(form.type);

    const changeType = (type: string) => {
        const next = runtimeFor(type);
        const prev = runtimeFor(form.type);
        setProbe(null);
        setForm(f => ({
            ...f,
            type,
            // Only replace name/url while they still hold the previous preset's
            // defaults — never clobber something the admin typed.
            name: !f.name || f.name === prev.label ? (next.label || type) : f.name,
            url: !f.url || f.url === prev.defaultUrl ? (next.defaultUrl || '') : f.url,
        }));
    };

    const runTest = async () => {
        setTesting(true);
        setProbe(await testRuntime({ type: form.type, url: form.url.trim(), apiKey: form.apiKey }));
        setTesting(false);
    };

    return (
        <div className="space-y-3 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] p-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <Select
                    value={form.type}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) => changeType(e.target.value)}
                    wrapperClassName="w-full"
                >
                    {runtimes.map((r: RuntimeInfo) => <option key={r.type} value={r.type}>{r.label}</option>)}
                </Select>
                <TextField
                    type="text"
                    value={form.name}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, name: e.target.value }))}
                    placeholder={t('admin_ai_config.add_name_placeholder', 'Display name (e.g. GPU box)')}
                    className="w-full"
                />
            </div>

            <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{current.description}</p>

            <TextField
                type="text"
                value={form.url}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, url: e.target.value }))}
                placeholder={current.defaultUrl || 'http://localhost:8000/v1'}
                className="w-full"
            />
            <TextField
                type="password"
                value={form.apiKey}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, apiKey: e.target.value }))}
                placeholder={t('admin_ai_config.add_key_placeholder', 'API key: only if you started the server with one (optional)')}
                className="w-full"
            />

            <div className="flex gap-2 items-center flex-wrap">
                <Button variant="secondary" disabled={!form.url.trim() || testing} onClick={runTest}>
                    {testing ? t('admin_ai_config.testing', 'Testing…') : t('admin_ai_config.add_test', 'Test connection')}
                </Button>
                <Button
                    variant="primary"
                    disabled={!form.url.trim() || saving}
                    onClick={() => onConnect({ ...form, url: form.url.trim(), name: form.name || current.label || form.type })}
                >
                    {saving ? t('admin_ai_config.add_connecting', 'Connecting…') : t('admin_ai_config.local_connect', 'Connect')}
                </Button>
                {current.docsUrl && (
                    <a href={current.docsUrl} target="_blank" rel="noreferrer" className={cx('underline text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', TEXT_SM)}>
                        {t('admin_ai_config.add_docs', '{label} docs', { label: current.label })}
                    </a>
                )}
            </div>

            <ProbeResult result={probe} />
        </div>
    );
};

export default AddRuntimeForm;
