// An installation administrator reviews, tests and then allows an exact, preinstalled Studio package.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { SettingsGroup } from '@/components/shared/SettingsList';
import { cx, TEXT_SM } from '@/ui/cx';
import { Button } from '@/ui/Button';
import {
    fetchVendors, setVendorOff, testVendorRelease, type VendorRelease, type VendorStatus,
} from '../Studio/AppStudio/code/libraryApi';

const KEY = ['studio-code-vendors'] as const;

type Command =
    | { action: 'test'; name: string; revision: string }
    | { action: 'allow'; name: string; revision: string; checkId: string }
    | { action: 'revoke'; name: string; revision?: string };

function submit(command: Command) {
    const { name, revision } = command;
    switch (command.action) {
        case 'test': return testVendorRelease(name, command.revision);
        case 'allow': return setVendorOff(name, false, { revision: command.revision, checkId: command.checkId });
        case 'revoke': return setVendorOff(name, true, revision ? { revision } : undefined);
    }
}

function statusText(v: VendorStatus, t: TranslateFn) {
    if (v.off === 'env') return t('studio_libraries.vendor_env', 'Turned off in the server settings.');
    if (v.off === 'instance') return t('studio_libraries.vendor_off', 'Off: a build that imports it is refused.');
    if (v.offered) return t('studio_libraries.vendor_on', 'On: app code may import it.');
    if (!v.release) return t('studio_libraries.vendor_missing', 'Not available on this server yet.');
    if (v.check?.ok) return t('studio_packages.ready', 'You can now allow this release.');
    return t('studio_packages.pending', 'Test this release before allowing it in apps.');
}

function ReviewDetails({ release, check }: { release: VendorRelease; check: VendorStatus['check'] }) {
    const { t } = useTranslation();
    return (
        <details className="mt-1 break-words text-[var(--ui-text-muted)]">
            <summary className="cursor-pointer text-[var(--text-primary)]">{t('studio_packages.review', 'Review package details')}</summary>
            <p className="mt-2">{release.mode === 'bundle'
                ? t('studio_packages.bundle', 'Included only in apps that import it')
                : t('studio_packages.frame', 'Provided by the shared React runtime')}</p>
            <dl className="mt-2 break-all [&_dd]:mb-2 [&_dd]:font-mono [&_dt]:font-medium">
                {release.license && <><dt>{t('studio_packages.license', 'Licence')}</dt><dd>{release.license}</dd></>}
                <dt>{t('studio_packages.revision', 'Release fingerprint')}</dt><dd>{release.revision}</dd>
                <dt>{t('studio_packages.integrity', 'Lockfile integrity')}</dt><dd>{release.integrity}</dd>
                {release.dependencies.length > 0 && <><dt>{t('studio_packages.dependencies', 'Dependencies')}</dt>
                    <dd><ul>{release.dependencies.map(d => (
                        <li key={d.name} className="mt-1"><strong>{`${d.name} ${d.version}`}</strong><br />{d.integrity}</li>
                    ))}</ul></dd></>}
                {check && <>
                    <dt>{t('studio_packages.checked_at', 'Last test')}</dt><dd><time dateTime={check.at}>{new Date(check.at).toLocaleString()}</time></dd>
                    <dt>{t('studio_packages.toolchain', 'Compiler')}</dt><dd>{check.toolchain}</dd>
                    {check.bundle && <><dt>{t('studio_packages.artifact', 'Test bundle fingerprint')}</dt><dd>{check.bundle}</dd></>}
                </>}
            </dl>
        </details>
    );
}

function CheckResult({ check }: { check: NonNullable<VendorStatus['check']> }) {
    const { t } = useTranslation();
    if (check.ok) return <p role="status">{t('studio_packages.tested', 'Type check, build and rendering passed.')}</p>;
    return <p role="alert" className="text-[var(--ui-danger)]">{check.stage === 'runtime'
        ? t('studio_packages.runtime_failed', 'The rendering test failed. Check the installed React runtime.')
        : t('studio_packages.compiler_failed', 'The type check or build failed. Check the compiler installation and limits.')}</p>;
}

function PackageInfo({ vendor }: { vendor: VendorStatus }) {
    const { t } = useTranslation();
    const { name, release, previous, check } = vendor;
    return (
        <div className="min-w-0 flex-1 basis-48">
            <p className="font-mono font-medium">{`${name} ${release?.version ?? vendor.major}`}</p>
            {release && previous && previous.revision !== release.revision && (
                <p>{t('studio_packages.previous', 'Previously approved version {version}', { version: previous.version })}</p>
            )}
            <p className="text-[var(--ui-text-muted)]">{statusText(vendor, t)}</p>
            {check && vendor.off !== 'env' && <CheckResult check={check} />}
            {release && <ReviewDetails release={release} check={check} />}
        </div>
    );
}

type RowProps = { vendor: VendorStatus; busy: boolean; testing: boolean; run: (command: Command) => void };

function Row({ vendor, busy, testing, run }: RowProps) {
    const { t } = useTranslation();
    const { name, release, check } = vendor;
    const byEnv = vendor.off === 'env';
    const allowed = vendor.offered && !vendor.off;
    const checked = release && check?.revision === release.revision ? check : null;
    const change = () => {
        if (allowed) run({ action: 'revoke', name, revision: release?.revision });
        else if (release && checked?.ok) run({ action: 'allow', name, revision: release.revision, checkId: checked.id });
    };
    return (
        <li className={cx('flex flex-wrap items-start justify-between gap-3 py-2 text-[var(--text-primary)]', TEXT_SM)} data-vendor={name}>
            <PackageInfo vendor={{ ...vendor, check: checked }} />
            <div className="flex flex-wrap items-center gap-3">
                {release && !byEnv && (
                    <Button size="sm" disabled={busy} busy={testing} onClick={() => run({ action: 'test', name, revision: release.revision })}
                        aria-label={t('studio_packages.test_label', 'Test {name} {version}', { name, version: release.version })}>
                        {testing ? t('studio_packages.testing', 'Testing…') : t('studio_packages.test', 'Test release')}
                    </Button>
                )}
                <label className="flex items-center gap-2">
                    <input type="checkbox" checked={allowed} disabled={busy || byEnv || (!allowed && !checked?.ok)}
                        onChange={change} aria-label={t('studio_libraries.vendor_allow', 'Allow {name}', { name })} />
                    {t('studio_libraries.vendor_allowed', 'Allowed')}
                </label>
            </div>
        </li>
    );
}

export default function StudioCodeVendorsEditor() {
    const { t } = useTranslation();
    const client = useQueryClient();
    const list = useQuery({ queryKey: KEY, queryFn: fetchVendors, retry: false });
    const change = useMutation({
        mutationFn: submit,
        onSuccess: vendors => { client.setQueryData(KEY, vendors); },
        onError: () => client.invalidateQueries({ queryKey: KEY }),
    });
    if (list.isError && !list.data) return null;
    const active = change.isPending ? change.variables : null;
    return (
        <div data-testid="studio-code-vendors">
            <SettingsGroup
                title={t('studio_libraries.vendors_title', 'Libraries for app code')}
                description={t('studio_packages.description', 'Manage app imports across all organisations on this server. Review and test an installed release before allowing it. Revoking access blocks new builds and restores. Published apps keep their saved code.')}
            >
                <ul className="divide-y divide-[var(--ui-border)]">
                    {(list.data ?? []).map(v => (
                        <Row key={v.name} vendor={v} busy={change.isPending} testing={active?.action === 'test' && active.name === v.name} run={change.mutate} />
                    ))}
                </ul>
                {change.isError && <p className={cx('mt-2 text-[var(--ui-danger)]', TEXT_SM)} role="alert">
                    {t('studio_packages.failed', 'Could not save this decision. Check the current release and test it again.')}
                </p>}
            </SettingsGroup>
        </div>
    );
}
