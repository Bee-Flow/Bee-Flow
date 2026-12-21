import { BadgeCheck, Check, ExternalLink, Globe, KeyRound, Plus, Server } from 'lucide-react';
import { useId, useState } from 'react';
import type { ServerMcpCandidate } from '@/api/queries/serverMcp';
import { useTranslation } from '@/hooks/useTranslation';
import { nOf } from '../../admin/Studio/KnowledgeStudio/plural';
import ServerLogo from '../ServerLogo';
import { appEvidence } from '@/shared/mcp/apps.mts';
import { AppBadge } from '../AppSupport';
import { catalogText } from '../libraryText';
import { CHIP, CHIP_SUCCESS, LABEL } from '../ui';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface CandidateRowProps {
    curated?: boolean;
    candidate: ServerMcpCandidate;
    installed: boolean;
    busy: boolean;
    disabled: boolean;
    onInstall: (candidate: ServerMcpCandidate, url?: string) => void;
}

/**
 * One installable server in the server administrator's install dialog. The
 * exact command (or address) is always on screen: for a local server that
 * line is the program this server is about to download and run.
 */
export default function CandidateRow({ candidate, installed, busy, disabled, onInstall, curated }: CandidateRowProps) {
    const { t } = useTranslation();
    const urlId = useId();
    const [asking, setAsking] = useState(false);
    const [url, setUrl] = useState(candidate.url || '');
    const local = candidate.transport !== 'http';
    const runs = local ? [candidate.command, ...(candidate.args || [])].filter(Boolean).join(' ') : (candidate.url || '');
    const creds = candidate.required_credentials || [];

    return (
        <li className="flex flex-col gap-2 px-3 py-3">
            <div className="flex items-start gap-3">
                <ServerLogo server={{ id: curated ? candidate.id : undefined, name: candidate.name }} />
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                        <span className={cx('truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>{candidate.name}</span>
                        {curated && candidate.verified && <BadgeCheck size={14} className="shrink-0 text-[var(--ui-success)]" aria-label={t('mcp_library.official', 'Official')} />}
                    </div>
                    {candidate.description && <p className={cx('m-0 mt-0.5 line-clamp-2 text-[var(--ui-text-muted)]', TEXT_SM)}>{curated ? catalogText(t, candidate.id, 'description', candidate.description) : candidate.description}</p>}
                    {curated && <AppBadge evidence={appEvidence(candidate.id)} />}
                    <code className={cx('mt-1 block break-all text-[var(--ui-text-muted)]', TEXT_XS)}>{runs}</code>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <span className={CHIP}>
                            {local
                                ? <><Server size={11} aria-hidden="true" />{t('mcp_library.runs_on.server', 'Runs on this server')}</>
                                : <><Globe size={11} aria-hidden="true" />{t('mcp_library.runs_on.remote', 'Remote')}</>}
                        </span>
                        {creds.length > 0 && (
                            <span className={CHIP}><KeyRound size={11} aria-hidden="true" />{nOf(t, 'mcp_library.server.n_member_keys', creds.length, '{count} key per member', '{count} keys per member')}</span>
                        )}
                    </div>
                </div>
                <div className="flex-shrink-0">
                    {installed ? (
                        <span className={CHIP_SUCCESS}><Check size={11} aria-hidden="true" />{t('mcp_library.server.installed_badge', 'Installed')}</span>
                    ) : candidate.viewOnly ? (
                        <a href={candidate.homepage || candidate.repository || '#'} target="_blank" rel="noopener noreferrer" className={cx('inline-flex h-[var(--ui-height-control-sm)] items-center gap-1 rounded-[var(--ui-radius-md)] px-3 font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]', TEXT_SM, FOCUS_RING)}>
                            {t('mcp_library.server.view_source', 'Source')}<ExternalLink size={12} aria-hidden="true" />
                        </a>
                    ) : (
                        <Button variant="secondary" size="sm" icon={Plus} busy={busy} disabled={disabled}
                            onClick={() => (candidate.configurable_url ? setAsking(true) : onInstall(candidate))}>
                            {t('mcp_library.server.install_one', 'Install')}
                        </Button>
                    )}
                </div>
            </div>
            {asking && (
                <div className="flex flex-col gap-2 pl-11">
                    <label htmlFor={urlId} className={LABEL}>{t('mcp_library.server.instance_url', 'Your instance\'s MCP address')}</label>
                    <TextField id={urlId} className="w-full font-mono" value={url} onChange={e => setUrl(e.target.value)} spellCheck={false} />
                    <div className="flex gap-2">
                        <Button variant="primary" size="sm" disabled={!url.trim() || busy} onClick={() => onInstall(candidate, url.trim())}>
                            {t('mcp_library.server.install_one', 'Install')}
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => setAsking(false)}>{t('mcp_library.drawer.cancel', 'Cancel')}</Button>
                    </div>
                </div>
            )}
        </li>
    );
}
