import { KeyRound, RefreshCw, CheckCircle2 } from 'lucide-react';
import { useEffect, useEffectEvent, useState } from 'react';
import { connectorState, statusLabel, toneOfConnector, type ConnectorConfig } from './connectorStatus';
import { useTranslation } from '@/hooks/useTranslation';
import FindingRow from '@/components/shared/FindingRow';
import type { SideDrawerMode } from '@/components/shared/SideDrawer';
import SideDrawer, { DrawerSection, DrawerFooter } from '@/components/shared/SideDrawer';
import ArticleRef from '../../shared/ArticleRef';
import StatusPill from '../../shared/StatusPill';
import { Select, Toggle, ActionButton, INPUT_CLASS, Fact, fmtStamp } from '../audits/auditForms';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

/**
 * ConnectorDrawer — the editor for one ISO evidence connector.
 *
 * Credentials live in the integration-connections vault; a connector only ever
 * references one, so this drawer picks a connection, never a secret. A linked
 * connection that the vault no longer lists stays visible as its own option,
 * "Linked connection not found (id)" in warning ink, instead of the select
 * silently reading "No connection linked". The settings box is raw JSON (the
 * connector families each want their own keys): it starts EMPTY when there
 * are no settings, so the placeholder shows the connector's example, and
 * invalid JSON refuses to save rather than writing `{}` over what was there.
 *
 * The header carries the status (connectorStatus, the same words as the
 * table); the connector's id is the title's tooltip. Actions sit in the
 * DrawerFooter: Sweep now on the left while the connector is on, Save on
 * the right.
 *
 * Handlers are the legacy page's, under the hub's names:
 * `onLoadConnections(id)`, `onSave(id, patch)`, `onSweep(id)`.
 */
export const CONNECTOR_DRAWER_WIDTH = 420;

export interface ConnectorRecord {
    id: string;
    titleKey: string;
    descKey: string;
    covered_controls?: string[];
    credential?: { provider: string } | null;
    settings_hint?: string | null;
    config?: (ConnectorConfig & { connection_id?: string | null; settings?: Record<string, unknown> | null }) | null;
}

interface ConnectorDraft {
    enabled: boolean;
    connection_id: string;
    settingsText: string;
}

function settingsTextOf(settings: Record<string, unknown> | null | undefined) {
    if (!settings || typeof settings !== 'object' || Object.keys(settings).length === 0) return '';
    return JSON.stringify(settings, null, 2);
}

function draftOf(connector: ConnectorRecord | null | undefined): ConnectorDraft | null {
    if (!connector) return null;
    return {
        enabled: !!connector.config?.enabled,
        connection_id: connector.config?.connection_id || '',
        settingsText: settingsTextOf(connector.config?.settings),
    };
}

interface ConnectorDrawerProps {
    connector?: ConnectorRecord | null;
    busy?: boolean;
    onLoadConnections?: (id: string) => Promise<unknown>;
    onSave?: (id: string, patch: Record<string, unknown>) => unknown;
    onSweep?: (id: string) => unknown;
    onClose: () => void;
    mode?: SideDrawerMode;
}

export default function ConnectorDrawer({
    connector, busy = false, onLoadConnections, onSave, onSweep, onClose, mode = 'inline',
}: ConnectorDrawerProps) {
    const { t, resolvedLocale } = useTranslation();
    const id = connector?.id || null;
    const cfg = connector?.config || null;

    const [draft, setDraft] = useState<ConnectorDraft | null>(() => draftOf(connector));
    const [connections, setConnections] = useState<{ id: string; label?: string; kind?: string }[]>([]);
    const [connectionsRead, setConnectionsRead] = useState(false);
    const [settingsError, setSettingsError] = useState(false);

    // A fresh draft when another connector opens — during render, keyed on its
    // id, so typing survives re-renders of the same connector.
    const [seenId, setSeenId] = useState(id);
    if (seenId !== id) {
        setSeenId(id);
        setSettingsError(false);
        setDraft(draftOf(connector));
        setConnections([]);
        setConnectionsRead(false);
    }

    const loadConnections = useEffectEvent(async (isAlive: () => boolean) => {
        if (!connector?.credential || typeof onLoadConnections !== 'function') return;
        try {
            const list = await onLoadConnections(connector.id);
            if (isAlive()) { setConnections(Array.isArray(list) ? list : []); setConnectionsRead(true); }
        } catch { if (isAlive()) setConnections([]); }
    });
    useEffect(() => {
        let alive = true;
        loadConnections(() => alive);
        return () => { alive = false; };
    }, [id]);

    if (!connector || !draft) return null;

    const title = t(connector.titleKey, connector.titleKey);
    const linked = draft.connection_id;
    // Only once the vault answered can a linked id be called "not found";
    // before that (or when the read failed) the option shows the bare id.
    const linkedMissing = !!linked && !connections.some(c => String(c.id) === String(linked));
    const missingOption = linkedMissing ? [{
        value: linked,
        label: connectionsRead ? t('compliance.conn_connection_missing', 'Linked connection not found ({id})', { id: linked }) : String(linked),
    }] : [];

    const save = () => {
        let settings;
        try { settings = JSON.parse(draft.settingsText.trim() || '{}'); }
        catch { setSettingsError(true); return; }
        setSettingsError(false);
        onSave?.(connector.id, {
            enabled: draft.enabled,
            connection_id: draft.connection_id || null,
            settings,
        });
    };

    return (
        <SideDrawer
            open
            onClose={onClose}
            mode={mode}
            width={CONNECTOR_DRAWER_WIDTH}
            ariaLabel={title}
            testId="connector-drawer"
            header={(
                <div className="flex flex-col gap-1 min-w-0">
                    <span className="flex items-center gap-2 min-w-0 flex-wrap">
                        <span className={cx('font-semibold text-[var(--ui-text)] min-w-0 [overflow-wrap:anywhere]', TEXT_MD)} title={connector.id} data-testid="connector-drawer-title">{title}</span>
                        <StatusPill tone={toneOfConnector(cfg)} testId="connector-drawer-status">{statusLabel(t, cfg)}</StatusPill>
                    </span>
                    {Array.isArray(connector.covered_controls) && connector.covered_controls.length > 0 && (
                        <ArticleRef testId="connector-drawer-controls">{connector.covered_controls.join(' · ')}</ArticleRef>
                    )}
                </div>
            )}
            footer={(
                <DrawerFooter
                    testId="connector-drawer-foot"
                    onPrimary={save}
                    primaryLabel={t('compliance.conn_save', 'Save connector')}
                    primaryIcon={CheckCircle2}
                    primaryDisabled={busy}
                >
                    {cfg?.enabled && (
                        <ActionButton icon={RefreshCw} disabled={busy} onClick={() => onSweep?.(connector.id)} data-testid="connector-drawer-sweep">
                            {t('compliance.conn_sweep_now', 'Sweep now')}
                        </ActionButton>
                    )}
                </DrawerFooter>
            )}
        >
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)} data-testid="connector-drawer-desc">
                {t(connector.descKey, connector.descKey)}
            </p>

            {cfg?.last_error && (
                <FindingRow
                    size="sm"
                    severity={connectorState(cfg) === 'failed' ? 'error' : 'warning'}
                    message={cfg.last_error}
                    testId="connector-drawer-error"
                />
            )}

            <Toggle
                checked={draft.enabled}
                onChange={(v) => setDraft(d => ({ ...d, enabled: v } as ConnectorDraft))}
                label={t('compliance.conn_enabled', 'Collect evidence from this system')}
                testId="connector-drawer-enabled"
            />

            {connector.credential && (
                <DrawerSection
                    label={t('compliance.conn_connection', 'Connection')}
                    hint={t('compliance.conn_connection_hint', 'Create a "{provider}" connection in Settings → Connections first — the secret stays in the encrypted vault.', { provider: connector.credential.provider })}
                >
                    <div className="flex items-center gap-2">
                        <KeyRound size={16} aria-hidden="true" className="shrink-0 text-[var(--ui-text-subtle)]" />
                        <Select
                            value={draft.connection_id}
                            onChange={(v) => setDraft(d => ({ ...d, connection_id: v } as ConnectorDraft))}
                            className="data-[missing=true]:text-[var(--warning-ink)]"
                            data-testid="connector-drawer-connection"
                            data-missing={linkedMissing && connectionsRead ? 'true' : undefined}
                            options={[
                                ...missingOption,
                                { value: '', label: t('compliance.conn_connection_none', 'No connection') },
                                ...connections.map(c => ({ value: c.id, label: `${c.label || c.id} (${c.kind})` })),
                            ]}
                        />
                    </div>
                </DrawerSection>
            )}

            <DrawerSection label={t('compliance.conn_settings', 'Settings (JSON)')} hint={connector.settings_hint || null}>
                <textarea
                    value={draft.settingsText}
                    rows={5}
                    spellCheck={false}
                    placeholder={connector.settings_hint ? `{ ${connector.settings_hint} }` : '{}'}
                    aria-label={t('compliance.conn_settings', 'Settings (JSON)')}
                    aria-invalid={settingsError || undefined}
                    onChange={e => setDraft(d => ({ ...d, settingsText: e.target.value } as ConnectorDraft))}
                    className={cx(INPUT_CLASS, 'font-mono resize-y aria-invalid:border-[var(--error)]')}
                    data-testid="connector-drawer-settings"
                />
                {settingsError && (
                    <span className={cx('text-[var(--error-ink)]', TEXT_SM)} data-testid="connector-drawer-settings-invalid">
                        {t('compliance.conn_settings_invalid', 'That is not valid JSON — nothing was saved.')}
                    </span>
                )}
            </DrawerSection>

            {cfg?.last_sweep_at && (
                <Fact label={t('compliance.conn_col_last', 'Last sweep')} testId="connector-drawer-last">
                    {fmtStamp(cfg.last_sweep_at, resolvedLocale || 'en')}
                </Fact>
            )}
        </SideDrawer>
    );
}
