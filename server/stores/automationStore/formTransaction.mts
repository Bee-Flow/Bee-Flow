/**
 * Transaction already opened by the caller. Keep the form store independent
 * of the database driver and describe the selected columns at each query.
 */
export interface FormTransaction {
    query<Row extends Record<string, unknown> = Record<string, unknown>>(
        sql: string, values: unknown[],
    ): Promise<{ rows: Row[] }>;
}
