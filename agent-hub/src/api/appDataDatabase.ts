// Where App Studio keeps app data, for the platform admin (server: routes/admin/appDataDatabase.mts):
// whether it has a database of its own and whether that answers, the apps per database, and the
// warehouse data still in the core database with its warning. Through mutate(): a refused request
// throws a RefusedError with the server's sentence. The operation key of apiTypes.generated.ts
// arrives with the next generation of the API types; the path is built here, in src/api, until then.

import { API_BASE, mutate } from './mutate';

export interface AppDataDatabaseStatus {
    separate: boolean;
    reachable: boolean;
    moving: boolean;
    apps: { core: number; app: number; failed: number };
    warehouseBytesOnCore: number;
    /** The bytes above which the admin is warned; 0 = never. */
    warnBytes: number;
    warn: boolean;
    role: { superuser: boolean; sameUserAsCore: boolean } | null;
    roleWarning: boolean;
    modelTablesAllowed: boolean;
}

export interface AppDataDatabaseApi {
    status(): Promise<AppDataDatabaseStatus>;
}

export const appDataDatabaseApi: AppDataDatabaseApi = {
    status: async () => (await mutate(`${API_BASE}/api/admin/app-data-database`)).json(),
};
