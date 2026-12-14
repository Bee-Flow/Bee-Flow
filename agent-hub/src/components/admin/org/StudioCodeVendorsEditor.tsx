// Organisation settings › Automations › "Libraries for app code": the fixed package of libraries the
// code of App Studio apps may import (server: routes/studioCodeAdmin.mts). Only the administrator of
// the installation sees and changes it; a library turned off here is refused in every build of every
// organisation. There is no library beyond these four and no free choice of packages.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { SettingsGroup } from '@/components/shared/SettingsList';
import { cx, TEXT_SM } from '@/ui/cx';
import { messageOf } from '@/utils/caughtError';
import { fetchVendors, setVendorOff, type VendorStatus } from '../Studio/AppStudio/code/libraryApi';

const KEY = ['studio-code-vendors'] as const;

function Row({ vendor, busy, onChange }: { vendor: VendorStatus; busy: boolean; onChange: (off: boolean) => void }) {
    const { t } = useTranslation();
    const byEnv = vendor.off === 'env';
    return (
        <li className="flex items-center justify-between gap-3" data-vendor={vendor.name}>
            <div className="min-w-0">
                <p className={cx('font-mono text-[var(--text-primary)]', TEXT_SM)}>{`${vendor.name} ${vendor.major}`}</p>
                <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {byEnv ? t('studio_libraries.vendor_env', 'Turned off in the server settings.')
                        : !vendor.offered && vendor.off === null ? t('studio_libraries.vendor_missing', 'Not available on this server yet.')
                            : vendor.off === 'instance' ? t('studio_libraries.vendor_off', 'Off: a build that imports it is refused.')
                                : t('studio_libraries.vendor_on', 'On: app code may import it.')}
                </p>
            </div>
            <label className={cx('flex shrink-0 items-center gap-2 text-[var(--text-primary)]', TEXT_SM)}>
                <input type="checkbox" checked={vendor.off === null} disabled={busy || byEnv} onChange={(e) => onChange(!e.target.checked)} aria-label={t('studio_libraries.vendor_allow', 'Allow {name}', { name: vendor.name })} />
                {t('studio_libraries.vendor_allowed', 'Allowed')}
            </label>
        </li>
    );
}

export default function StudioCodeVendorsEditor() {
    const { t } = useTranslation();
    const client = useQueryClient();
    const [problem, setProblem] = useState<string | null>(null);
    const list = useQuery({ queryKey: KEY, queryFn: fetchVendors, retry: false });
    const change = useMutation({
        mutationFn: ({ name, off }: { name: string; off: boolean }) => setVendorOff(name, off),
        onSuccess: (vendors) => { setProblem(null); client.setQueryData(KEY, vendors); },
        onError: (e) => setProblem(messageOf(e, t('studio_libraries.vendor_failed', 'Could not change the library.'))),
    });
    if (list.isError) return null;
    return (
        <div data-testid="studio-code-vendors">
            <SettingsGroup
                title={t('studio_libraries.vendors_title', 'Libraries for app code')}
                description={t('studio_libraries.vendors_desc', 'The libraries the code of an app may import, for every organisation on this server. Turn one off and a build that imports it is refused; apps must then be built again.')}
            >
                <ul className="space-y-3">
                    {(list.data ?? []).map((v) => <Row key={v.name} vendor={v} busy={change.isPending} onChange={(off) => change.mutate({ name: v.name, off })} />)}
                </ul>
                {problem ? <p className={cx('mt-2 text-[var(--ui-danger)]', TEXT_SM)} role="alert">{problem}</p> : null}
            </SettingsGroup>
        </div>
    );
}
