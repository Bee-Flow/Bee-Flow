import { Ban, BadgeCheck, Globe, ListChecks, ShieldCheck } from 'lucide-react';
import { useId, useState } from 'react';
import ChoiceCards from '../../shared/ChoiceCards';
import toast from '../../shared/Toast';
import { useMcpPolicyQuery, useSaveMcpPolicy } from '@/api/queries/mcpLibrary';
import type { RemoteMode } from '@/api/queries/mcpLibrary';
import { useTranslation } from '@/hooks/useTranslation';
import { errorText, policyDescription, policyLabel } from '../libraryText';
import { ALERT_ERROR, CARD, DASHED, HINT, LABEL } from '../ui';
import { Button } from '@/ui/Button';
import { FIELD } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

const parseHosts = (text: string) => text.split(/[\s,]+/).map(h => h.trim()).filter(Boolean);

/**
 * What organisation admins may install, for the whole server. The server
 * re-checks it on every tool call, so tightening it also stops what is
 * already installed (those servers are kept, not deleted).
 */
export default function PolicyCard() {
    const { t } = useTranslation();
    const query = useMcpPolicyQuery();
    const save = useSaveMcpPolicy();
    const hostsId = useId();
    const [mode, setMode] = useState<RemoteMode | null>(null);
    const [hostsText, setHostsText] = useState<string | null>(null);

    if (query.isLoading) {
        return <div className="h-40 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] motion-safe:animate-pulse" role="status"><span className="sr-only">{t('mcp_library.loading', 'Loading the MCP library…')}</span></div>;
    }
    if (query.isError || !query.data) {
        return (
            <div role="alert" className={DASHED}>
                <p className={cx('m-0 flex-1 text-[var(--ui-text)]', TEXT_MD)}>{errorText(t, query.error)}</p>
                <Button variant="secondary" size="sm" onClick={() => query.refetch()}>{t('mcp_library.retry', 'Try again')}</Button>
            </div>
        );
    }

    const stored = query.data.policy;
    const current = mode ?? stored.remote;
    const hosts = hostsText ?? stored.allowedHosts.join('\n');
    const dirty = current !== stored.remote || (current === 'allowlist' && parseHosts(hosts).join('\n') !== stored.allowedHosts.join('\n'));
    const icon = { off: Ban, official: BadgeCheck, allowlist: ListChecks, any: Globe } as const;

    const submit = () => save.mutate(
        { remote: current, allowedHosts: current === 'allowlist' ? parseHosts(hosts) : stored.allowedHosts },
        { onSuccess: () => { setMode(null); setHostsText(null); toast.success(t('mcp_library.policy.saved', 'Policy saved')); } },
    );

    return (
        <section className={CARD} aria-labelledby={`${hostsId}-title`}>
            <div className="flex items-start gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-[var(--ui-radius-md)] bg-[var(--ui-success-soft)] text-[var(--ui-success)]">
                    <ShieldCheck className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                    <h3 id={`${hostsId}-title`} className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('mcp_library.policy.title', 'What organisation admins may install')}</h3>
                    <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('mcp_library.policy.intro', 'Organisation libraries only ever connect to remote servers over https; they never run code on this server and can never reach a private network. This decides which remote servers.')}
                    </p>
                </div>
            </div>

            <ChoiceCards
                value={current}
                onChange={setMode}
                ariaLabel={t('mcp_library.policy.title', 'What organisation admins may install')}
                columns={2}
                appearance="radio"
                disabled={save.isPending}
                options={query.data.modes.map(m => ({
                    value: m,
                    label: policyLabel(t, m),
                    description: policyDescription(t, m),
                    Icon: icon[m],
                    badge: m === 'official' ? t('mcp_library.policy.recommended', 'Recommended') : undefined,
                }))}
            />

            {current === 'allowlist' && (
                <div>
                    <label htmlFor={hostsId} className={LABEL}>{t('mcp_library.policy.hosts', 'Allowed hosts')}</label>
                    <textarea
                        id={hostsId}
                        rows={4}
                        className={cx(FIELD, 'h-auto w-full resize-y py-2 font-mono')}
                        value={hosts}
                        onChange={e => setHostsText(e.target.value)}
                        placeholder={t('mcp_library.policy.hosts_example', 'mcp.example.com\n*.internal-tools.example.com')}
                        spellCheck={false}
                    />
                    <p className={HINT}>{t('mcp_library.policy.hosts_hint', 'One host per line. *.example.com allows every subdomain. No https://, ports or paths.')}</p>
                </div>
            )}

            <div>
                <h4 className={cx('m-0 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_library.policy.official_hosts', 'Official endpoints')}</h4>
                <p className={cx('m-0 mt-1 break-words font-mono text-[var(--ui-text-muted)]', TEXT_XS)}>{query.data.officialHosts.join(' · ')}</p>
            </div>

            {save.isError && <div role="alert" className={ALERT_ERROR}>{errorText(t, save.error)}</div>}
            {dirty && (
                <div className="flex gap-2">
                    <Button variant="primary" busy={save.isPending} onClick={submit}>
                        {t('mcp_library.policy.save', 'Save policy')}
                    </Button>
                    <Button variant="secondary" onClick={() => { setMode(null); setHostsText(null); }} disabled={save.isPending}>
                        {t('mcp_library.drawer.cancel', 'Cancel')}
                    </Button>
                </div>
            )}
        </section>
    );
}
