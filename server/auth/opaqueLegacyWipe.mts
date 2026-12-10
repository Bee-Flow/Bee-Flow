/**
 * The daily wipe of retired legacy material (auth/opaqueAccount.mts).
 *
 * An account that moved to OPAQUE v2 keeps what its old password (or PIN) opened for
 * CRYPTO_FALLBACK_DAYS after `legacyRetiredAt`, so a client that cannot do OPAQUE still signs in.
 * After that this job clears it:
 *   - a password account (it has `opaqueRecord`): the password hash, the password-wrapped DEK
 *     and its salt;
 *   - a PIN account (`opaquePinRecord` only): the PIN-wrapped DEK and its salt. The password an
 *     administrator may have allowed such an account is its own and stays.
 * CRYPTO_FALLBACK_DAYS=0 keeps the material for good. The recovery wrap is never touched.
 *
 * Idempotent UPDATEs, safe when two replicas run it the same day. start() is called by a boot
 * phase (boot/startupPrunes.js); requiring this module starts nothing.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

const DAY_MS = 24 * 60 * 60 * 1000;

export interface WipeDeps {
    run: (sql: string, params: unknown[]) => Promise<{ rowCount?: number | null }>;
    fallbackDays: () => number;
    now: () => number;
}

const realDeps = (): WipeDeps => ({
    run: (sql, params) => (nodeRequire('../db') as { run: WipeDeps['run'] }).run(sql, params),
    fallbackDays: () => (nodeRequire('../security/cryptoTransition.mts') as { fallbackDays: () => number }).fallbackDays(),
    now: () => Date.now(),
});

const PASSWORD_WIPE = `UPDATE users SET "passwordHash" = NULL, "wrappedDEK" = NULL, "kekSalt" = NULL
     WHERE "kdfMode" = 'opaque_v2' AND "opaqueRecord" IS NOT NULL
       AND "legacyRetiredAt" IS NOT NULL AND "legacyRetiredAt" < $1
       AND ("passwordHash" IS NOT NULL OR "wrappedDEK" IS NOT NULL OR "kekSalt" IS NOT NULL)`;

const PIN_WIPE = `UPDATE users SET "wrappedDEK" = NULL, "kekSalt" = NULL
     WHERE "kdfMode" = 'opaque_v2' AND "opaquePinRecord" IS NOT NULL AND "opaqueRecord" IS NULL
       AND "legacyRetiredAt" IS NOT NULL AND "legacyRetiredAt" < $1
       AND ("wrappedDEK" IS NOT NULL OR "kekSalt" IS NOT NULL)`;

/** Wipe what is past its retention now. Returns how many accounts lost their legacy material. */
export async function wipeRetiredLegacyMaterial(deps: WipeDeps = realDeps()): Promise<number> {
    const days = deps.fallbackDays();
    if (days === 0) return 0;
    const cutoff = new Date(deps.now() - days * DAY_MS);
    const passwords = await deps.run(PASSWORD_WIPE, [cutoff]);
    const pins = await deps.run(PIN_WIPE, [cutoff]);
    return (passwords.rowCount ?? 0) + (pins.rowCount ?? 0);
}

/** Once shortly after boot, then daily. */
export function start(): void {
    const log = nodeRequire('../telemetry/log') as { info: (...a: unknown[]) => void; error: (...a: unknown[]) => void };
    const runOnce = async () => {
        try {
            const n = await wipeRetiredLegacyMaterial();
            if (n) log.info(`[OPAQUE] wiped the retired legacy material of ${n} account(s)`);
        } catch (err) {
            log.error('[OPAQUE] legacy material wipe failed:', (err as Error).message);
        }
    };
    setTimeout(runOnce, 150_000).unref();
    setInterval(runOnce, DAY_MS).unref();
}
