/**
 * Analytics settings.
 *
 * Connection + consent (as before), plus two things that were previously
 * impossible from the UI: per-site session-recording opt-in, and a connection
 * diagnostic that shows the internal-vs-public URL split — the standard way
 * this integration half-works (the browser loads /script.js fine from the
 * public origin while every server→Umami call quietly fails).
 */
import { ArrowLeft, ExternalLink, Globe, Loader2, CheckCircle2, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { analyticsApi, analyticsFetch } from '../../analyticsApi';
import { rich } from '../rich';
import { Card, ErrorNote } from '../AsyncCard';
import type { TrackerSettings, RecorderSettings, CheckItem, DiagnoseResponse, StatusResponse, SettingsSectionProps, RecorderCardProps, ConnectionCardProps, RowProps } from './SettingsSection.types';
import { SitesCard } from './SitesCard';
import { TrackerCard, Field, Toggle, labelClass } from './TrackerCard';
import { GROUP_LABEL, HEADING, HINT } from '../text';
import { ALERT_SUCCESS, RANGE_INPUT } from '@/components/mcpLibrary/ui';
import ChoiceCards from '@/components/shared/ChoiceCards';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { TextField } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

export default function SettingsSection({ settings, sites = [], onSaved, onSitesChanged, onClose }: SettingsSectionProps) {
    const { t } = useTranslation();
    const [enabled, setEnabled] = useState(!!settings?.enabled);
    const [consentMode, setConsentMode] = useState(settings?.consentMode || 'cookieless');
    const [url, setUrl] = useState(settings?.url || '');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [apiToken, setApiToken] = useState('');
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);

    const [tracker, setTracker] = useState<TrackerSettings>(settings?.tracker || {});
    const [recorder, setRecorder] = useState<RecorderSettings>(settings?.recorder || {});
    const patchTracker = (k: string, v: string | boolean) => setTracker(prev => ({ ...prev, [k]: v }));
    const patchRecorder = (k: string, v: string | number) => setRecorder(r => ({ ...r, [k]: v }));

    const save = async () => {
        setSaving(true); setErr(null); setMsg(null);
        try {
            const body: Record<string, unknown> = { enabled, consentMode, url, tracker, recorder };
            // Only send credentials the operator actually typed, so a blank
            // field never wipes a stored secret.
            if (username) body.username = username;
            if (password) body.password = password;
            if (apiToken) body.apiToken = apiToken;
            const res = await analyticsFetch(analyticsApi.settings(), {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            // "Connected" would be a claim we cannot support: `configured` only
            // means the fields are non-empty, nothing has been probed. Point at
            // the diagnostic that actually checks.
            setMsg(res?.configured
                ? t('cms_site.analytics.settings.saved', 'Saved. Run the diagnostic below to confirm the whole chain works.')
                : t('cms_site.analytics.settings.saved_incomplete', 'Saved — add a URL and credentials to connect.'));
            setUsername(''); setPassword(''); setApiToken('');
            onSaved?.(res);
        } catch (e) {
            setErr((e as Error).message);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="absolute inset-0 overflow-auto">
            <div className="flex max-w-[720px] flex-col gap-4 p-6 md:p-8">
                <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                        {onClose && (
                            <IconButton icon={ArrowLeft} onClick={onClose} title={t('cms_site.analytics.settings.back', 'Back to dashboard')} label={t('cms_site.analytics.settings.back', 'Back to dashboard')} />
                        )}
                        <h2 className={HEADING}>{t('cms_site.analytics.settings.title', 'Analytics settings')}</h2>
                    </div>
                    <p className={HINT}>
                        {t('cms_site.analytics.settings.intro', 'Connect your self-hosted Umami instance. Visitor data stays on your own infrastructure.')}
                    </p>
                </div>

                {err && <ErrorNote message={err} />}
                {msg && <div role="status" className={ALERT_SUCCESS}>{msg}</div>}

                <Card>
                    <div className="flex flex-col gap-4">
                        <Toggle label={t('cms_site.analytics.settings.enable', 'Enable tracking')} hint={t('cms_site.analytics.settings.enable_hint', 'Injects the tracker on your live published site.')} checked={enabled} onChange={setEnabled} />
                        <Field label={t('cms_site.analytics.settings.url', 'Umami URL')} hint={t('cms_site.analytics.settings.url_hint', "Public URL of your Umami instance, e.g. https://stats.your-domain.com. The visitor's browser loads the tracker from here.")}>
                            <TextField value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://stats.example.com" />
                        </Field>

                        <div className="flex flex-col gap-1.5">
                            <span className={labelClass}>{t('cms_site.analytics.settings.consent', 'Consent mode')}</span>
                            <ChoiceCards
                                ariaLabel={t('cms_site.analytics.settings.consent', 'Consent mode')}
                                columns={2}
                                value={consentMode}
                                onChange={setConsentMode}
                                options={[
                                    { value: 'cookieless', label: t('cms_site.analytics.settings.cookieless', 'Cookieless'), description: t('cms_site.analytics.settings.cookieless_desc', 'No cookies, no consent banner needed') },
                                    { value: 'cookies', label: t('cms_site.analytics.settings.cookies', 'Cookies'), description: t('cms_site.analytics.settings.cookies_desc', 'Loads only after the visitor accepts cookies') },
                                ]}
                            />
                            <p className={HINT}>
                                {t('cms_site.analytics.settings.cookies_note', 'In “Cookies” mode nothing is counted until a visitor presses Accept — including your own test visits.')}
                            </p>
                        </div>

                        <div className="flex flex-col gap-4 border-t border-[var(--ui-border)] pt-4">
                            <p className={GROUP_LABEL}>{settings?.configured ? t('cms_site.analytics.settings.credentials_stored', 'Credentials (stored — leave blank to keep)') : t('cms_site.analytics.settings.credentials', 'Credentials')}</p>
                            <Field label={t('cms_site.analytics.settings.username', 'Username')} hint={t('cms_site.analytics.settings.username_hint', 'Umami admin user (for token login).')}>
                                <TextField value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" placeholder={settings?.configured ? '••••••••' : 'admin'} />
                            </Field>
                            <Field label={t('cms_site.analytics.settings.password', 'Password')}>
                                <TextField type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" placeholder={settings?.configured ? '••••••••' : ''} />
                            </Field>
                            <Field label={t('cms_site.analytics.settings.api_token', 'API token (optional)')} hint={t('cms_site.analytics.settings.api_token_hint', 'Use instead of username/password if your instance issues API keys.')}>
                                <TextField value={apiToken} onChange={(e) => setApiToken(e.target.value)} autoComplete="off" placeholder={settings?.configured ? '••••••••' : ''} />
                            </Field>
                        </div>

                        <div className="flex items-center gap-3">
                            <Button variant="primary" onClick={save} disabled={saving} busy={saving}>
                                {saving ? t('cms_site.analytics.settings.saving', 'Saving…') : t('cms_site.analytics.settings.save', 'Save settings')}
                            </Button>
                            {url && (
                                <a href={url} target="_blank" rel="noreferrer" className={cx('inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] underline-offset-2 hover:text-[var(--ui-text)] hover:underline', TEXT_SM, FOCUS_RING)}>
                                    {t('cms_site.analytics.settings.open_umami', 'Open Umami')} <ExternalLink className="size-4" aria-hidden="true" />
                                </a>
                            )}
                        </div>
                    </div>
                </Card>

                <TrackerCard tracker={tracker} onChange={patchTracker} onSave={save} saving={saving} />
                <RecorderCard recorder={recorder} maskLevels={settings?.maskLevels} onChange={patchRecorder} />
                <DiagnoseCard />
                <ConnectionCard configured={settings?.configured} />
                <SitesCard sites={sites} onChanged={onSitesChanged} />

                <div className={cx('flex items-start gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <Globe className="mt-px size-4 shrink-0" aria-hidden="true" />
                    <span>{t('cms_site.analytics.settings.website_note', 'A Umami "website" is created automatically per CMS site the first time you publish it (or save here while a site is live).')}</span>
                </div>
            </div>
        </div>
    );
}

function RecorderCard({ recorder, maskLevels = ['strict', 'moderate'], onChange }: RecorderCardProps) {
    const { t } = useTranslation();
    const rate = Number(recorder.sampleRate ?? 1);
    return (
        <Card title={t('cms_site.analytics.settings.recorder_title', 'Session recording quality')}>
            <Field label={t('cms_site.analytics.settings.sample_label', 'Record {pct}% of consenting sessions', { pct: Math.round(rate * 100) })}
                hint={t('cms_site.analytics.settings.sample_hint', "Umami's own default is 15%, which on a marketing site means most real visits are never recorded and the heatmap looks broken. 100% is the right answer until you have real volume.")}>
                <input type="range" min="0.05" max="1" step="0.05" value={rate}
                    onChange={(e) => onChange('sampleRate', Number(e.target.value))}
                    className={cx(RANGE_INPUT, 'my-2')} />
            </Field>
            <div className="flex flex-col gap-1.5">
                <span className={labelClass}>{t('cms_site.analytics.settings.masking', 'Input masking')}</span>
                <ChoiceCards
                    ariaLabel={t('cms_site.analytics.settings.masking', 'Input masking')}
                    columns={2}
                    value={recorder.maskLevel || 'strict'}
                    onChange={(l) => onChange('maskLevel', l)}
                    options={maskLevels.map(l => ({
                        value: l,
                        label: l === 'strict' ? t('cms_site.analytics.settings.mask_strict', 'Strict') : t('cms_site.analytics.settings.mask_moderate', 'Moderate'),
                        description: l === 'strict' ? t('cms_site.analytics.settings.mask_strict_desc', 'Mask all text input')
                            : t('cms_site.analytics.settings.mask_moderate_desc', 'Mask passwords and marked fields'),
                    }))}
                />
                {recorder.maskLevel === 'moderate' && (
                    <p className={cx('m-0 text-[var(--ui-warning)]', TEXT_SM)}>
                        {t('cms_site.analytics.settings.mask_warning', 'Moderate masking records what visitors type into unmarked fields, which can include personal data. Strict is the safer default for a privacy-first product.')}
                    </p>
                )}
            </div>
        </Card>
    );
}

/**
 * End-to-end diagnostic.
 *
 * Every failure mode on this integration presents identically — an empty
 * dashboard — so this walks the chain in causal order and names the first thing
 * that is actually broken.
 */
function DiagnoseCard() {
    const { t } = useTranslation();
    const [state, setState] = useState<{ checks: CheckItem[] | null; loading: boolean; error: string | null }>({ checks: null, loading: false, error: null });

    const run = useCallback(async () => {
        setState({ checks: null, loading: true, error: null });
        try {
            const data = await analyticsFetch(analyticsApi.diagnose()) as DiagnoseResponse | null;
            setState({ checks: data?.checks || [], loading: false, error: null });
        } catch (e) {
            setState({ checks: null, loading: false, error: (e as Error).message });
        }
    }, []);

    return (
        <Card title={t('cms_site.analytics.settings.diagnose', 'Diagnose')} action={
            <Button variant="secondary" size="sm" onClick={run} disabled={state.loading} busy={state.loading}>
                {state.loading ? t('cms_site.analytics.settings.checking', 'Checking…') : t('cms_site.analytics.settings.run_checks', 'Run checks')}
            </Button>
        }>
            {state.error ? <ErrorNote message={state.error} onRetry={run} compact />
                : !state.checks ? (
                    <p className={HINT}>
                        {t('cms_site.analytics.settings.diagnose_intro', 'Checks the whole chain — switch, credentials, reachability, the script your visitors actually load, site registration and consent — and stops at the first thing that is broken.')}
                    </p>
                ) : (
                    <div className="flex flex-col gap-3">
                        {state.checks.map((c: CheckItem) => <CheckRow key={c.id} check={c} />)}
                    </div>
                )}
        </Card>
    );
}

const CHECK_STYLE: Record<string, { color: string; mark: string; }> = {
    pass: { color: 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]', mark: '✓' },
    warn: { color: 'bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]', mark: '!' },
    fail: { color: 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]', mark: '✕' },
    skip: { color: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]', mark: '–' },
    info: { color: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]', mark: 'i' },
};

function CheckRow({ check }: { check: CheckItem }) {
    const s = CHECK_STYLE[check.status] || CHECK_STYLE.info;
    return (
        <div className="flex items-start gap-2.5">
            <span className={cx(s.color, 'mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-[var(--ui-radius-sm)] font-semibold', TEXT_XS)}>{s.mark}</span>
            <div className="min-w-0">
                <div className={cx('text-[var(--ui-text)]', TEXT_MD)}>{check.label}</div>
                {check.detail && (
                    <div className={cx('break-words text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {check.detail}
                    </div>
                )}
            </div>
        </div>
    );
}

function ConnectionCard({ configured }: ConnectionCardProps) {
    const { t } = useTranslation();
    const [state, setState] = useState<{ data: StatusResponse | null; loading: boolean; error: string | null }>({ data: null, loading: true, error: null });

    const check = useCallback(async () => {
        setState(s => ({ ...s, loading: true, error: null }));
        try {
            const data = await analyticsFetch(analyticsApi.status()) as StatusResponse | null;
            setState({ data, loading: false, error: null });
        } catch (e) {
            setState({ data: null, loading: false, error: (e as Error).message });
        }
    }, []);

    useEffect(() => { check(); }, [check]);

    const d = state.data;
    return (
        <Card title={t('cms_site.analytics.settings.connection', 'Connection')}>
            {state.loading ? (
                <div className={cx('flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" /> {t('cms_site.analytics.settings.checking', 'Checking…')}
                </div>
            ) : state.error ? (
                <ErrorNote message={state.error} onRetry={check} compact />
            ) : (
                <div className={cx('flex flex-col gap-2', TEXT_MD)}>
                    <Row label={t('cms_site.analytics.settings.status', 'Status')} value={
                        d?.reachable
                            ? <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ui-success)]">
                                <CheckCircle2 className="size-4" aria-hidden="true" /> {d.websiteCount === 1
                                    ? t('cms_site.analytics.settings.connected_one', 'Connected · {n} website', { n: d.websiteCount })
                                    : t('cms_site.analytics.settings.connected_many', 'Connected · {n} websites', { n: d.websiteCount })}
                              </span>
                            : <span className={cx('inline-flex items-center gap-1.5 font-medium', configured ? 'text-[var(--ui-danger)]' : 'text-[var(--ui-text-muted)]')}>
                                <XCircle className="size-4" aria-hidden="true" /> {configured ? t('cms_site.analytics.settings.not_reachable', 'Not reachable') : t('cms_site.analytics.settings.not_configured', 'Not configured')}
                              </span>
                    } />
                    <Row label={t('cms_site.analytics.settings.public_url', 'Public URL (browser)')} value={d?.publicUrl || '—'} mono />
                    <Row label={t('cms_site.analytics.settings.internal_url', 'Server URL (internal)')} value={d?.internalUrl || '—'} mono />
                    {d?.error && <ErrorNote message={d.error} onRetry={check} compact />}
                    {d?.usingInternalOverride && (
                        <p className={HINT}>
                            {rich(t('cms_site.analytics.settings.internal_note', '{code} is set on the server, so stats are fetched over the internal address while visitors load the tracker from the public one. These are meant to differ — if you point the internal one at localhost the server will try to call itself and every panel will fail.'), { code: 'UMAMI_URL' })}
                        </p>
                    )}
                    <Button variant="secondary" size="sm" onClick={check} className="self-start">{t('cms_site.analytics.settings.test_again', 'Test again')}</Button>
                </div>
            )}
        </Card>
    );
}

// ── Small parts ──────────────────────────────────────────────────────

function Row({ label, value, mono }: RowProps) {
    return (
        <div className="flex justify-between gap-3">
            <span className="text-[var(--ui-text-muted)]">{label}</span>
            <span className={cx('break-all text-right text-[var(--ui-text)]', mono && cx('font-mono', TEXT_SM))}>{value}</span>
        </div>
    );
}
