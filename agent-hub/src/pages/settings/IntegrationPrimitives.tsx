import { useState } from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import type { IntegrationRowProps, ApiKeyFieldProps, DisconnectButtonProps } from './IntegrationsSection.types';

// ── Connection state ──────────────────────────────────────────────────────────
// Every tile says where it stands: Connected, Not connected, or Managed by your
// organisation (the organisation set the link up; the member cannot change it).
// A dot plus a word, like StatusPill, with the words of a connection.
// Translations come from the hook, not a `t` prop (callers forgot to pass one).
export type ConnectionStateKind = 'connected' | 'not_connected' | 'managed';

const STATE_DOT: Record<ConnectionStateKind, string> = {
    connected: 'bg-[var(--ui-success)]',
    not_connected: 'border border-[var(--ui-text-subtle)] bg-transparent',
    managed: 'bg-[var(--ui-info)]',
};

const STATE_WORD: Record<ConnectionStateKind, [key: string, english: string]> = {
    connected: ['member_settings.state_connected', 'Connected'],
    not_connected: ['member_settings.state_not_connected', 'Not connected'],
    managed: ['member_settings.state_managed', 'Managed by your organisation'],
};

export const ConnectionState = ({ state }: { state: ConnectionStateKind }) => {
    const { t } = useTranslation();
    const [key, english] = STATE_WORD[state];
    return (
        <span className="inline-flex flex-shrink-0 items-center gap-1.5 text-[12px] leading-4 text-[var(--text-secondary)]" data-testid="connection-state" data-state={state}>
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${STATE_DOT[state]}`} />
            {t(key, english)}
        </span>
    );
};

// ── Integration tile (expands inline) ─────────────────────────────────────────
// Shared by every tile of Settings → Connections (IntegrationsSection,
// SimpleApiKeyIntegration, the OAuth cards, Microsoft 365, Scaleway billing):
// the system, one sentence on what connecting enables, and its state.
export const IntegrationRow = ({ icon, name, description, connected, managed = false, badge, children }: IntegrationRowProps) => {
    const [expanded, setExpanded] = useState(false);
    const state: ConnectionStateKind = managed ? 'managed' : connected ? 'connected' : 'not_connected';

    return (
        <div data-tour="integration-card" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)]">
            <button
                type="button"
                aria-expanded={expanded}
                className="w-full flex items-start gap-3 px-4 py-3.5 text-left rounded-xl transition-colors hover:bg-[var(--bg-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
                onClick={() => setExpanded(v => !v)}
            >
                <div className="w-8 h-8 rounded-md flex items-center justify-center flex-shrink-0 overflow-hidden">
                    {icon}
                </div>
                <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <p className="m-0 text-sm font-medium text-[var(--text-primary)]">{name}</p>
                        <ConnectionState state={state} />
                        {/* An explicit badge renders next to the state (e.g. "Update
                            needed" when a connected integration needs re-consent). */}
                        {badge || null}
                    </div>
                    <p className="m-0 mt-0.5 text-[13px] text-[var(--text-muted)]">{description}</p>
                </div>
                <svg
                    aria-hidden="true"
                    className={`mt-2 flex-shrink-0 transition-transform text-[var(--text-muted)] w-[13px] h-[13px] ${expanded ? 'rotate-90' : ''}`}
                    fill="none" stroke="currentColor" viewBox="0 0 24 24"
                >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
            </button>

            {expanded && (
                <div className="px-4 pb-4 pt-3 space-y-3 border-t border-[var(--border-subtle)]">
                    {children}
                </div>
            )}
        </div>
    );
};
// ── Field helpers ─────────────────────────────────────────────────────────────
// The Save / Disconnect labels come from the hook, not from a `t` prop: most
// rows never passed one, so their button read "Save" in every language.
export const ApiKeyField = ({ placeholder, value, onChange, onSave, saving, hint, canSave }: ApiKeyFieldProps) => {
    const { t } = useTranslation();
    return (
        <div>
            <div className="flex gap-2">
                <input
                    type="password"
                    value={value}
                    onChange={onChange}
                    placeholder={placeholder}
                    aria-label={placeholder}
                    // These are API tokens, not account passwords — without this the
                    // browser's password manager offers to save them.
                    autoComplete="off"
                    data-1p-ignore
                    data-lpignore="true"
                    className="flex-1 px-3 py-2 rounded-lg border outline-none text-[13px] focus:border-[var(--accent-primary)] transition-colors [background:var(--bg-primary)] [border-color:var(--border-default)]! [color:var(--text-primary)]!"
                    onKeyDown={e => e.key === 'Enter' && (canSave ?? value.trim()) && onSave()}
                />
                <button
                    type="button"
                    onClick={onSave}
                    disabled={saving || !(canSave ?? value.trim())}
                    className="px-4 py-2 rounded-lg text-[13px] font-medium text-white disabled:opacity-40 transition-opacity bg-[var(--accent-primary)]"
                >
                    {saving ? '…' : t('settings.save', 'Save')}
                </button>
            </div>
            {hint && <p className="text-[11px] mt-1.5 text-[var(--text-muted)]">{hint}</p>}
        </div>
    );
};

export const DisconnectButton = ({ onDisconnect, disconnecting }: DisconnectButtonProps) => {
    const { t } = useTranslation();
    return (
        <button
            type="button"
            onClick={onDisconnect}
            disabled={disconnecting}
            className="px-4 py-2 rounded-lg text-[13px] font-medium transition-opacity disabled:opacity-50 [background:var(--bg-primary)] [color:var(--text-muted)]! [border:1px_solid_var(--border-default)]"
        >
            {disconnecting ? '…' : t('settings.disconnect', 'Disconnect')}
        </button>
    );
};
