import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { integrationsAdminKeys, useNcScopeQuery } from '@/api/queries/integrationsAdmin';
import { useTranslation } from '@/hooks/useTranslation';
import type { ScopeMap, ScopeBody } from './NcScopeSection.types';
import { MODE_ALL, MODE_SELECTED, MODE_OFF, ScopeRow } from './ScopeRow';
import { apiRequest } from '@/api/typedRequest';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

// ── Folder tree (lazy, one PROPFIND level per expansion) ────────────────────

// ── Flat resource picker (calendars, boards, rooms, …) ──────────────────────

// ── One catalog row + its disclosure panel ──────────────────────────────────

// ── The section ─────────────────────────────────────────────────────────────

const NcScopeSection = () => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const scopeQuery = useNcScopeQuery<ScopeMap>(); // { [id]: {name, mode, selected, scopable, resource} }
    const integrations: ScopeMap | null = scopeQuery.data ?? null;
    const setIntegrations = (next: ScopeMap | null | ((cur: ScopeMap | null) => ScopeMap | null)) => {
        queryClient.setQueryData<ScopeMap | null>(integrationsAdminKeys.ncScope, (cur) => (typeof next === 'function' ? next(cur ?? null) : next));
    };
    const loadError: string | null = scopeQuery.isError ? (scopeQuery.error.message || t('nc_scope.load_error', 'Could not load access settings')) : null;
    const [saveState, setSaveState] = useState('idle');     // idle | saving | saved | error
    const [confirmRevoke, setConfirmRevoke] = useState(false);
    const savedTimer = useRef<NodeJS.Timeout | undefined>(undefined);

    const persist = useCallback(async (body: ScopeBody) => {
        setSaveState('saving');
        try {
            const res = await apiRequest('PUT /api/nc-scope', { body });
            const data = await res.json().catch(() => ({}));
            queryClient.setQueryData<ScopeMap | null>(integrationsAdminKeys.ncScope, data.integrations ?? null);
            setSaveState('saved');
            clearTimeout(savedTimer.current);
            savedTimer.current = setTimeout(() => setSaveState('idle'), 2000);
        } catch (_) {
            setSaveState('error');
        }
    }, [queryClient]);

    const onModeChange = (id: string, mode: string) => {
        // Optimistic words update; the PUT response is authoritative.
        setIntegrations(cur => ({ ...cur, [id]: { ...(cur as ScopeMap)[id], mode } }));
        persist({ integrations: { [id]: mode === MODE_SELECTED ? { mode, selected: integrations?.[id]?.selected || [] } : { mode } } });
    };

    const onSelectionSave = (id: string, selected: string[]) => {
        persist({ integrations: { [id]: { mode: MODE_SELECTED, selected } } });
    };

    const revokeAll = async () => {
        setConfirmRevoke(false);
        setSaveState('saving');
        try {
            const res = await apiRequest('POST /api/nc-scope/revoke-all');
            const data = await res.json().catch(() => ({}));
            setIntegrations(data.integrations ?? null);
            setSaveState('saved');
        } catch (_) { setSaveState('error'); }
    };

    const reset = async () => {
        setSaveState('saving');
        try {
            const res = await apiRequest('POST /api/nc-scope/reset');
            const data = await res.json().catch(() => ({}));
            setIntegrations(data.integrations ?? null);
            setSaveState('saved');
        } catch (_) { setSaveState('error'); }
    };

    if (loadError) return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{loadError}</p>;
    if (!integrations) {
        return (
            <p className={cx('m-0 flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="nc-scope-loading">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" /> {t('nc_scope.loading', 'Loading…')}
            </p>
        );
    }

    const anyNarrowed = Object.values(integrations).some(e => e.mode !== MODE_ALL);
    const allOff = Object.values(integrations).every(e => e.mode === MODE_OFF);

    return (
        <div data-testid="nc-scope-section">
            <div className="mb-1 flex items-baseline justify-between gap-3">
                <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                    {t('nc_scope.title', 'What Bee Flow may access')}
                </h3>
                <span className={cx(saveState === 'error' ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]', TEXT_XS)} data-testid="nc-scope-savestate">
                    {saveState === 'saving' ? t('nc_scope.saving', 'Saving…')
                        : saveState === 'saved' ? t('nc_scope.saved', '✓ Saved')
                        : saveState === 'error' ? t('nc_scope.save_error', '⚠ Not saved — try again')
                        : ''}
                </span>
            </div>
            <p className={cx('m-0 mb-3 text-[var(--ui-text-muted)]', TEXT_MD)}>
                {t('nc_scope.intro', 'Share parts of your Nextcloud with Bee Flow the way you would with a colleague — and take them back any time. Enforced on the server for chats, automations and apps alike.')}
            </p>
            <div className="overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
                {Object.entries(integrations).map(([id, entry], i, arr) => (
                    <ScopeRow
                        key={id}
                        id={id}
                        entry={entry}
                        last={i === arr.length - 1}
                        onModeChange={onModeChange}
                        onSelectionSave={onSelectionSave}
                        t={t}
                    />
                ))}
            </div>
            <div className="flex items-center justify-between mt-3">
                <Button
                    variant="ghost"
                    size="sm"
                    onClick={anyNarrowed ? reset : undefined}
                    disabled={!anyNarrowed}
                    data-testid="nc-scope-reset"
                >
                    {t('nc_scope.reset', 'Reset to default')}
                </Button>
                {confirmRevoke ? (
                    <span className={cx('flex flex-wrap items-center gap-2 text-[var(--ui-text)]', TEXT_SM)}>
                        {t('nc_scope.revoke_confirm', 'Turn off all Nextcloud access?')}
                        <Button variant="danger" size="sm" onClick={revokeAll} data-testid="nc-scope-revoke-yes">
                            {t('nc_scope.revoke_yes', 'Yes, revoke')}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setConfirmRevoke(false)}>
                            {t('nc_scope.revoke_no', 'Keep')}
                        </Button>
                    </span>
                ) : (
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setConfirmRevoke(true)}
                        disabled={allOff}
                        data-testid="nc-scope-revoke"
                    >
                        {t('nc_scope.revoke', 'Revoke all Nextcloud access')}
                    </Button>
                )}
            </div>
        </div>
    );
};

export default NcScopeSection;
