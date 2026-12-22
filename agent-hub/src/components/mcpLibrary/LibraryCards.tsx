import { BadgeCheck, Globe, KeyRound, Lock, LogIn, Plus, Server, Users } from 'lucide-react';
import { useId } from 'react';
import type { ReactNode } from 'react';
import type { CatalogEntry, InstalledServer, ServerWideServer } from '../../api/queries/mcpLibrary';
import { useTranslation } from '../../hooks/useTranslation';
import { accessSummary, catalogText, categoryLabel, toolCount } from './libraryText';
import { AppBadge } from './AppSupport';
import ServerLogo from './ServerLogo';
import { CARD, CARD_BUTTON, CHIP, CHIP_SUCCESS, CHIP_WARNING, DOT_LIVE, DOT_OFF, DOT_WARN } from './ui';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

function StatusWord({ tone, children }: { tone: 'live' | 'off' | 'warn'; children: ReactNode }) {
    const dot = tone === 'live' ? DOT_LIVE : tone === 'warn' ? DOT_WARN : DOT_OFF;
    const ink = tone === 'live' ? 'text-[var(--success-ink)]' : tone === 'warn' ? 'text-[var(--warning-ink)]' : 'text-[var(--ui-text-muted)]';
    return (
        <span className={cx('inline-flex shrink-0 items-center gap-1.5 font-medium', TEXT_XS, ink)}>
            <span className={dot} aria-hidden="true" />
            {children}
        </span>
    );
}

export function InstalledStatus({ server }: { server: InstalledServer }) {
    const { t } = useTranslation();
    if (server.blockedByPolicy) return <StatusWord tone="warn">{t('mcp_library.status.blocked', 'Blocked by policy')}</StatusWord>;
    if (server.status === 'active') return <StatusWord tone="live">{t('mcp_library.status.running', 'Running')}</StatusWord>;
    if (server.status === 'draft') return <StatusWord tone="warn">{t('mcp_library.status.unfinished', 'Unfinished')}</StatusWord>;
    return <StatusWord tone="off">{t('mcp_library.status.off', 'Off')}</StatusWord>;
}

export function InstalledCard({ server, catalog, onOpen }: { server: InstalledServer; catalog?: CatalogEntry | null; onOpen: () => void }) {
    const { t } = useTranslation();
    return (
        <button type="button" className={CARD_BUTTON} onClick={onOpen} aria-label={t('mcp_library.card.open', 'Open {name}', { name: server.name })}>
            <div className="flex items-start gap-3 w-full">
                <ServerLogo server={{ id: server.catalogId, name: server.name, repository: catalog?.repository, homepage: catalog?.homepage }} />
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                        <span className={cx('truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>{server.name}</span>
                        {server.official && <BadgeCheck size={14} className="shrink-0 text-[var(--ui-success)]" aria-label={t('mcp_library.official', 'Official')} />}
                    </div>
                    <div className={cx('mt-0.5 truncate text-[var(--ui-text-muted)]', TEXT_SM)}>{server.host}</div>
                </div>
                <InstalledStatus server={server} />
            </div>
            <div className="mt-auto flex flex-wrap items-center gap-1.5 w-full">
                <span className={CHIP}>{toolCount(t, server.enabledToolCount)}</span>
                <AppBadge detected={server.tools.some(tool => tool.hasApp && tool.enabled) ? 'tool' : server.hasAppResources ? 'resource' : undefined} />
                <span className={CHIP}><Users size={11} aria-hidden="true" />{accessSummary(t, server.access)}</span>
                {server.credentialMode === 'shared' && <span className={CHIP}><KeyRound size={11} aria-hidden="true" />{t('mcp_library.key.shared_short', 'Shared key')}</span>}
                {server.signIn && <span className={CHIP}><LogIn size={11} aria-hidden="true" />{t('mcp_setup.signin.label', 'Sign-in')}</span>}
                {server.credentialMode === 'personal' && !server.signIn && <span className={CHIP}><KeyRound size={11} aria-hidden="true" />{t('mcp_library.key.personal_short', 'Own keys')}</span>}
            </div>
        </button>
    );
}

export function ServerWideCard({ server, onOpen }: { server: ServerWideServer; onOpen: () => void }) {
    const { t } = useTranslation();
    const inUse = server.access.mode !== 'nobody';
    return (
        <button type="button" className={CARD_BUTTON} onClick={onOpen} aria-label={t('mcp_library.card.open', 'Open {name}', { name: server.name })}>
            <div className="flex items-start gap-3 w-full">
                <ServerLogo server={{ id: server.id, name: server.name, icon: server.icon }} />
                <div className="min-w-0 flex-1">
                    <div className={cx('truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>{server.name}</div>
                    <div className={cx('mt-0.5 line-clamp-2 text-[var(--ui-text-muted)]', TEXT_SM)}>{server.description}</div>
                </div>
                {!server.available
                    ? <StatusWord tone="off">{t('mcp_library.status.not_in_plan', 'Not in plan')}</StatusWord>
                    : inUse
                        ? <StatusWord tone="live">{t('mcp_library.status.in_use', 'In use')}</StatusWord>
                        : <StatusWord tone="off">{t('mcp_library.status.off', 'Off')}</StatusWord>}
            </div>
            <div className="mt-auto flex flex-wrap items-center gap-1.5 w-full">
                <span className={CHIP}>{toolCount(t, server.toolCount)}</span>
                {server.hasApps && <AppBadge detected="tool" />}
                {inUse && <span className={CHIP}><Users size={11} aria-hidden="true" />{accessSummary(t, server.access)}</span>}
                <span className={CHIP}>
                    {server.runsOn === 'server'
                        ? <><Server size={11} aria-hidden="true" />{t('mcp_library.runs_on.server', 'Runs on this server')}</>
                        : <><Globe size={11} aria-hidden="true" />{t('mcp_library.runs_on.remote', 'Remote')}</>}
                </span>
            </div>
        </button>
    );
}

export function CatalogCard({ entry, onAdd, lockedReason }: { entry: CatalogEntry; onAdd: () => void; lockedReason: string | null }) {
    const { t } = useTranslation();
    const titleId = useId();
    const installed = entry.installedIds.length > 0;
    return (
        <div className={CARD}>
            <div className="flex items-start gap-3">
                <ServerLogo server={{ id: entry.id, name: entry.name, repository: entry.repository, homepage: entry.homepage }} />
                <div className="min-w-0 flex-1">
                    <h4 id={titleId} className={cx('m-0 flex items-center gap-1.5 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                        <span className="truncate">{entry.name}</span>
                        {!entry.selfHosted && <BadgeCheck size={14} className="shrink-0 text-[var(--ui-success)]" aria-label={t('mcp_library.official', 'Official')} />}
                    </h4>
                    <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{catalogText(t, entry.id, 'description', entry.description)}</p>
                </div>
            </div>
            <div className="mt-auto flex items-end gap-3">
                <div className="flex-1 min-w-0 flex flex-wrap gap-1.5">
                    <span className={CHIP}>{categoryLabel(t, entry.category)}</span>
                    <AppBadge evidence={entry.appSupport} />
                    {entry.signIn ? <span className={CHIP}><LogIn size={11} aria-hidden="true" />{t('mcp_setup.signin.label', 'Sign-in')}</span> : entry.authStyle === 'none'
                        ? <span className={CHIP_SUCCESS}>{t('mcp_library.card.no_key', 'No key needed')}</span>
                        : <span className={CHIP}><KeyRound size={11} aria-hidden="true" />{t('mcp_library.card.needs_key', 'Needs a key')}</span>}
                    {entry.selfHosted && <span className={CHIP_WARNING}>{t('mcp_library.card.self_hosted', 'Your own instance')}</span>}
                </div>
                {lockedReason ? (
                    <span className={cx('inline-flex shrink-0 items-center gap-1 text-[var(--ui-text-muted)]', TEXT_XS)} title={lockedReason} aria-label={lockedReason}>
                        <Lock size={12} aria-hidden="true" />
                        {t('mcp_library.card.locked', 'Not allowed')}
                    </span>
                ) : (
                    <Button variant={installed ? 'ghost' : 'secondary'} size="sm" icon={Plus} aria-describedby={titleId} onClick={onAdd}>
                        {installed ? t('mcp_library.card.add_again', 'Add again') : t('mcp_library.card.add', 'Add')}
                    </Button>
                )}
            </div>
            {lockedReason && entry.signInAvailable === false && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{lockedReason}</p>}
        </div>
    );
}

export function CustomServerCard({ onAdd }: { onAdd: () => void }) {
    const { t } = useTranslation();
    return (
        <button
            type="button"
            onClick={onAdd}
            className={cx('flex flex-col items-start gap-2 rounded-[var(--ui-radius-lg)] border border-dashed border-[var(--ui-border-strong)] p-4 text-left transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
        >
            <span className="grid size-8 place-items-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]">
                <Plus className="size-4" aria-hidden="true" />
            </span>
            <span className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t('mcp_library.custom.title', 'Connect another server')}</span>
            <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_library.custom.desc', 'Any remote MCP server your server administrator allows, by its https address.')}</span>
        </button>
    );
}
