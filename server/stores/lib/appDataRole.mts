/**
 * The database user and database for app data (STUDIO_APP_DATABASE_URL, stores/appDataDb.mts), as
 * the SQL an operator runs once as a Postgres superuser; docs/docs/self-hosting/env.md shows the
 * same statements.
 *
 * The user may log in and owns the app database, so it creates the `app_<id>` schemas there. It is
 * no superuser, creates no databases or roles and bypasses no row security, and it is granted
 * nothing on the core database: a query of it on a platform table is a permission error
 * (`permission denied`, SQLSTATE 42501), even on the same Postgres server.
 */

const quoteIdent = (name: string): string => `"${String(name).replace(/"/g, '""')}"`;
const quoteLiteral = (value: string): string => `'${String(value).replace(/'/g, "''")}'`;

export type AppDataRoleOptions = {
    /** The user's name, e.g. beeflow_app_data. */
    role: string;
    /** The app database's name, e.g. beeflow_app_data; left out, no database is created. */
    database?: string;
    /** The user's password; left out, the user gets none (a test, or a server that signs in otherwise). */
    password?: string;
};

/** The statements, in the order they run. */
export function appDataRoleSql({ role, database, password }: AppDataRoleOptions): string[] {
    const login = password ? `LOGIN PASSWORD ${quoteLiteral(password)}` : 'LOGIN';
    const statements = [
        `CREATE ROLE ${quoteIdent(role)} ${login} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
    ];
    if (database) statements.push(`CREATE DATABASE ${quoteIdent(database)} OWNER ${quoteIdent(role)}`);
    return statements;
}
