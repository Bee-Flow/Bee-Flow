// @typecheck
/**
 * The settings row: read (with jsonb shape repair), the table-driven
 * merge-on-write, and the columns with their own writers (onboarding stamp,
 * SCC attestations, RoPA review, retention heartbeat).
 *
 * The db helpers and the store's initDB come in from the barrel
 * (stores/complianceStore.js), so this module requires no database itself.
 */

const { SETTINGS_FIELDS, SETTINGS_READONLY } = require('./settingsFields');

const _cloneFallback = (f) => (f.fallback !== undefined ? JSON.parse(JSON.stringify(f.fallback)) : null);

function _emptySettings(orgId) {
    const out = { organization_id: orgId || 'default' };
    for (const f of [...SETTINGS_FIELDS, ...SETTINGS_READONLY]) out[f.col] = _cloneFallback(f);
    return out;
}

/**
 * Normalise a row from the driver: jsonb columns come back parsed by pg, but
 * a text-typed mock, a legacy CSV import or a NULL cell must still yield the
 * declared shape (array/object), never `null` or a string the UI has to guard.
 */
function _parseSettingsRow(row) {
    const out = { ...row };
    for (const f of [...SETTINGS_FIELDS, ...SETTINGS_READONLY]) {
        if (f.kind !== 'jsonb') continue;
        let v = out[f.col];
        if (typeof v === 'string') {
            try { v = JSON.parse(v); } catch { v = undefined; }
        }
        const wantArray = Array.isArray(f.fallback);
        const ok = v != null && (wantArray ? Array.isArray(v) : (typeof v === 'object' && !Array.isArray(v)));
        out[f.col] = ok ? v : _cloneFallback(f);
    }
    return out;
}

/** Resolve one field's value from the patch + the stored row per the rules above. */
function _mergeField(f, patch, existing) {
    const fallback = _cloneFallback(f);
    let v;
    if (f.legacy) {
        v = patch[f.col] ?? existing?.[f.col] ?? fallback;
    } else if (Object.prototype.hasOwnProperty.call(patch, f.col) && patch[f.col] !== undefined) {
        v = patch[f.col] === null ? fallback : patch[f.col];
    } else {
        v = existing?.[f.col] ?? fallback;
    }
    return f.kind === 'jsonb' ? JSON.stringify(v) : v;
}

const _bindCast = (f) => (f.kind === 'jsonb' ? '::jsonb' : '');

/**
 * @param {{ run: Function, getOne: Function, initDB: () => Promise<any>,
 *           withTransaction: typeof import('../../db').withTransaction, addEvidence: Function }} deps
 */
function createSettings({ run, getOne, initDB, withTransaction, addEvidence }) {
    async function getSettings(orgId) {
        await initDB();
        const row = await getOne(`SELECT * FROM compliance_settings WHERE organization_id = $1`, [orgId || 'default']);
        if (!row) return _emptySettings(orgId);
        return _parseSettingsRow(row);
    }

    /**
     * The insert fills historical defaults. The conflict branch writes only
     * request-owned fields, so concurrent disjoint saves do not overwrite
     * each other's controls or evidence stamps.
     */
    async function writeSettings(query, orgId, patch) {
        const cols = SETTINGS_FIELDS.map(f => f.col);
        const binds = SETTINGS_FIELDS.map((f, i) => `$${i + 2}${_bindCast(f)}`);
        const values = SETTINGS_FIELDS.map(f => _mergeField(f, patch, null));
        const assignments = SETTINGS_FIELDS
            .filter(f => Object.hasOwn(patch, f.col) && patch[f.col] !== undefined && (!f.legacy || patch[f.col] !== null))
            .map(f => `${f.col} = EXCLUDED.${f.col}`);
        const { rows } = await query(`
            INSERT INTO compliance_settings (organization_id, ${cols.join(', ')})
            VALUES ($1, ${binds.join(', ')})
            ON CONFLICT (organization_id) DO UPDATE SET
                ${[...assignments, 'updated_at = NOW()'].join(', ')}
            RETURNING *
        `, [orgId, ...values]);
        return _parseSettingsRow(rows[0]);
    }

    async function saveSettings(orgId, patch) {
        await initDB();
        return writeSettings(run, orgId, patch || {});
    }

    /**
     * Serialize changes to the effective retention period and decision,
     * including the first save, and append the audit entry before commit.
     * @param {string} orgId
     * @param {Record<string, any>} patch
     * @param {(current: Record<string, any>) => Record<string, unknown> | null} decide
     */
    async function saveSettingsWithRetention(orgId, patch, decide) {
        await initDB();
        return withTransaction(async client => {
            await client.query(`
                INSERT INTO compliance_settings (organization_id) VALUES ($1)
                ON CONFLICT (organization_id) DO NOTHING
            `, [orgId]);
            const { rows } = await client.query(`SELECT * FROM compliance_settings WHERE organization_id = $1 FOR UPDATE`, [orgId]);
            const audit = decide(_parseSettingsRow(rows[0]));
            const saved = await writeSettings(client.query.bind(client), orgId, patch);
            if (audit) {
                await addEvidence({
                    organization_id: orgId, subject_type: 'setting', subject_id: 'memory_retention',
                    payload: audit,
                }, client);
            }
            return saved;
        });
    }

    async function markOnboarded(orgId) {
        await initDB();
        await run(`
            UPDATE compliance_settings SET onboarded_at = NOW(), updated_at = NOW()
            WHERE organization_id = $1 AND onboarded_at IS NULL
        `, [orgId]);
    }

    // ───────────────────────── SCC attestation ─────────────────────────
    //
    // Admins confirm that Standard Contractual Clauses are in place for a given
    // processor (operator name as it appears in integration_activity_log.operator).
    // Each entry stores who attested and when so it is auditable via the evidence
    // chain. Removing an operator does NOT delete prior evidence rows.

    async function setSccConfirmed(orgId, operator, confirmed, attestedBy) {
        await initDB();
        const existing = await getSettings(orgId);
        const list = Array.isArray(existing.scc_confirmed_operators) ? existing.scc_confirmed_operators : [];
        const filtered = list.filter(e => (e?.operator || '').toLowerCase() !== String(operator).toLowerCase());
        const next = confirmed
            // Keep the DORA register-of-information fields (contract_ref, critical,
            // country) a previous attestation may carry — re-confirming SCC must
            // not silently drop them (CHECK-CATALOGUE §2.6).
            ? [...filtered, {
                ...(list.find(e => (e?.operator || '').toLowerCase() === String(operator).toLowerCase()) || {}),
                operator, attested_by: attestedBy || null, attested_at: new Date().toISOString(),
            }]
            : filtered;
        await run(`
            INSERT INTO compliance_settings (organization_id, scc_confirmed_operators, updated_at)
            VALUES ($1, $2::jsonb, NOW())
            ON CONFLICT (organization_id)
            DO UPDATE SET scc_confirmed_operators = EXCLUDED.scc_confirmed_operators, updated_at = NOW()
        `, [orgId, JSON.stringify(next)]);
        return next;
    }

    // ───────────────────────── RoPA review ─────────────────────────

    async function markRopaReviewed(orgId, reviewerId) {
        await initDB();
        await run(`
            INSERT INTO compliance_settings (organization_id, ropa_reviewed_at, ropa_reviewed_by, updated_at)
            VALUES ($1, NOW(), $2, NOW())
            ON CONFLICT (organization_id)
            DO UPDATE SET ropa_reviewed_at = NOW(), ropa_reviewed_by = $2, updated_at = NOW()
        `, [orgId, reviewerId || null]);
    }

    // ───────────────────────── Retention enforcer heartbeat ─────────────────────────

    async function markRetentionRun(orgId) {
        await initDB();
        await run(`
            INSERT INTO compliance_settings (organization_id, last_retention_run_at, updated_at)
            VALUES ($1, NOW(), NOW())
            ON CONFLICT (organization_id)
            DO UPDATE SET last_retention_run_at = NOW(), updated_at = NOW()
        `, [orgId]);
    }

    return {
        getSettings,
        saveSettings,
        saveSettingsWithRetention,
        markOnboarded,
        setSccConfirmed,
        markRopaReviewed,
        markRetentionRun,
    };
}

module.exports = { createSettings };
