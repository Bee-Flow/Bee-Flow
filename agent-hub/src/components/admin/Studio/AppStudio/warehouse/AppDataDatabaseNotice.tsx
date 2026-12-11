// Where App Studio keeps app data, as notices for the platform admin above the server licence
// (api/appDataDatabase.ts): the warning above 20 GB of warehouse data in the core database, an app
// database that does not answer, a user of it with more rights than app data needs, apps whose move
// failed, and a move that runs. Nothing is drawn while all is well, or when the status cannot be
// read (a server that predates it). The api is injectable (tests).

import { useQuery } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { appDataDatabaseApi } from '@/api/appDataDatabase';
import type { AppDataDatabaseApi, AppDataDatabaseStatus } from '@/api/appDataDatabase';
import { ALERT_INFO } from '@/components/shared/adminUi';
import { formatBytes } from '@/utils/dateFormatters';

type T = ReturnType<typeof useTranslation>['t'];

/** An answer in the status's shape (a server that predates the route answers something else, or its page). */
function isStatus(s: unknown): s is AppDataDatabaseStatus {
    const v = s as Partial<AppDataDatabaseStatus> | null;
    return !!v && typeof v === 'object' && typeof v.separate === 'boolean' && !!v.apps && typeof v.apps === 'object';
}

/** The notices the status calls for, in the order of their weight; none while all is well. */
function appDataNotices(s: AppDataDatabaseStatus, t: T): string[] {
    if (!isStatus(s)) return [];
    const lines: string[] = [];
    if (s.separate && !s.reachable) {
        lines.push(t('studio_warehouse.database.unreachable', 'The app database (STUDIO_APP_DATABASE_URL) does not answer. Apps cannot read or write their data until it does.'));
    }
    if (s.warn) {
        lines.push(t('studio_warehouse.database.warn',
            '{size} of data loaded by sources is in the main database (the warning starts above {limit}). Loading there shares the database with chat and sign-in: give app data a database of its own with STUDIO_APP_DATABASE_URL.',
            { size: formatBytes(s.warehouseBytesOnCore), limit: formatBytes(s.warnBytes) }));
    }
    if (s.roleWarning) {
        lines.push(t('studio_warehouse.database.role', 'The user of the app database has more rights than app data needs: give it a user of its own without rights on the platform tables.'));
    }
    if (s.apps.failed > 0) {
        lines.push(t('studio_warehouse.database.failed', '{n} apps could not be moved to the app database. The server tries again at the next start; its log names the cause.', { n: s.apps.failed }));
    }
    if (s.moving) lines.push(t('studio_warehouse.database.moving', 'App data is being moved to its own database.'));
    return lines;
}

export default function AppDataDatabaseNotice({ api = appDataDatabaseApi }: { api?: AppDataDatabaseApi }) {
    const { t } = useTranslation();
    const { client, attached } = useOptionalQueryClient();
    const status = useQuery({ queryKey: ['admin', 'app-data-database'], queryFn: () => api.status(), enabled: attached, staleTime: 60_000, retry: false }, client);
    if (!status.data) return null;
    const lines = appDataNotices(status.data, t);
    if (!lines.length) return null;
    return (
        <section aria-label={t('studio_warehouse.database.title', 'App data')} className="mb-4 flex flex-col gap-2">
            {lines.map((line) => (
                <p key={line} className={`${ALERT_INFO} m-0`} role="status">
                    <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
                    <span>{line}</span>
                </p>
            ))}
        </section>
    );
}
