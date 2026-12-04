import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import DataTable, { TableRow, TableCell, TABLE_FOLDED_ONLY } from '@/components/shared/DataTable';
import { ShieldCheck } from 'lucide-react';
import { EmptyState } from '@/ui/EmptyState';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import useDrawerMode from '../shared/useDrawerMode';
import { Intro, RegisterLayout } from './audits/auditForms';
import DpiaDrawer, { DpiaPill, DPIA_DRAWER_WIDTH } from './dpia/DpiaDrawer';
import type { DpiaRecord, DpiaRow } from './dpia/DpiaDrawer';
import type { RowLike } from '@/components/shared/DataTable';

export { defaultExpiry } from './dpia/DpiaDrawer';

/**
 * DpiaPage — data-protection impact assessments (GDPR Art. 35), one row per
 * high-risk agent.
 *
 * The rows are derived from the per-source Art-35 check results (they carry the
 * agent id/name and the risk reason in their evidence), joined with what is on
 * record. A row's pill says it in words: "Assessed 14 Jul" or "No DPIA", with
 * how and until when in its tooltip; the stripe is the check's status. The
 * risk reason is a column while the table is 900px wide and a line under the
 * agent's name below that, so the Art. 35 trigger never folds away.
 *
 * Opening a row opens dpia/DpiaDrawer: the recorded assessment as a summary,
 * or the questionnaire for an agent with none. Both paths persist through
 * `data.dpia.save(agentId, body)`. Where the drawer goes follows the width
 * the register has (useDrawerMode): beside the table while the table keeps
 * room, over it otherwise, a dialog on a phone.
 *
 * Nothing about the agent's content leaves this page: the payload is the
 * admin's own answers plus the stamps.
 */

export const DPIA_CHECK_ID = 'GDPR-Art35-dpia-high-risk';

/** One per-agent result of the Art-35 check, as far as the rows read it. */
interface DpiaCheck {
    check_id: string;
    scope_id?: string;
    status: string;
    evidence?: { agent_name?: string; risk_reason?: string } | null;
}

export function dpiaRows(checks: unknown[] | null | undefined, dpiaList: unknown): DpiaRow[] {
    return ((Array.isArray(checks) ? checks : []) as DpiaCheck[])
        .filter(c => c.check_id === DPIA_CHECK_ID && c.scope_id)
        .map(c => ({
            agentId: c.scope_id as string,
            agentName: c.evidence?.agent_name || c.scope_id as string,
            riskReason: c.evidence?.risk_reason || null,
            status: c.status,
            dpia: ((Array.isArray(dpiaList) ? dpiaList : []) as DpiaRecord[]).find(d => d.agent_id === c.scope_id) || null,
        }));
}

const COLUMNS = Object.freeze([
    Object.freeze({ id: 'agent', label: 'compliance.dpia_col_agent', width: '1fr' }),
    Object.freeze({ id: 'reason', label: 'compliance.dpia_col_reason', width: '1fr', foldBelow: 900 }),
    Object.freeze({ id: 'status', label: 'compliance.dpia_col_status', width: '150px' }),
]);
const COLUMN_FALLBACKS: Readonly<Record<string, string>> = Object.freeze({ agent: 'Agent', reason: 'Why it is high-risk', status: 'DPIA' });

/** The stripe: the Art-35 check's own status for this agent. */
function accentOf(status?: string) {
    if (status === 'pass') return 'success';
    return status === 'warn' ? 'warning' : 'error';
}

interface DpiaPageArgs {
    data?: {
        dpia?: {
            dpiaList?: DpiaRecord[] | null;
            savingId?: string | number | boolean | null;
            save?: (agentId: string, body: Record<string, unknown>) => unknown;
            pdfUrlFor?: (agentId: string) => string;
        } | null;
        core?: { checks?: unknown[] | null } | null;
    };
    isMobile?: boolean | undefined;
    focusId?: string | null;
    exportsEnabled?: boolean | undefined;
    dl?: (url: string) => string | null;
}

export default function DpiaPage({ data = {}, isMobile = false, focusId = null, exportsEnabled = true, dl }: DpiaPageArgs) {
    const { t } = useTranslation();
    const state = data.dpia || {};
    const core = data.core || {};

    const dpiaList = state.dpiaList;
    const loading = dpiaList === null || dpiaList === undefined;
    const rows = dpiaRows(core.checks, dpiaList);

    const [openId, setOpenId] = useState<string | null>(focusId ? String(focusId) : null);
    const selected = rows.find(r => String(r.agentId) === String(openId)) || null;
    const [frameRef, drawerMode] = useDrawerMode({ isMobile, drawerWidth: DPIA_DRAWER_WIDTH });

    const columns = COLUMNS.map(c => ({ ...c, label: t(c.label, COLUMN_FALLBACKS[c.id]) }));
    const openRow = (row: DpiaRow) => setOpenId(prev => (String(prev) === String(row.agentId) ? null : row.agentId));

    const pdfUrl = selected?.dpia && exportsEnabled && typeof state.pdfUrlFor === 'function' && typeof dl === 'function'
        ? dl(state.pdfUrlFor(selected.agentId))
        : null;

    // Keyed on the agent and the record's stamp: another agent, or a save that
    // landed, mounts a fresh drawer (see DpiaDrawer).
    const drawer = selected && (
        <DpiaDrawer
            key={`${selected.agentId}|${selected.dpia?.approved_at ?? ''}`}
            row={selected}
            mode={drawerMode}
            saving={state.savingId === selected.agentId}
            pdfUrl={pdfUrl}
            onSave={(agentId, body) => state.save?.(agentId, body)}
            onClose={() => setOpenId(null)}
        />
    );

    return (
        <RegisterLayout
            isMobile={isMobile}
            testId="dpia-page"
            drawer={drawer}
            drawerMode={drawerMode}
            frameRef={frameRef}
            toolbar={(
                <Intro testId="dpia-intro">
                    {t('compliance.dpia_subtitle', 'An agent that processes personal data at scale, or decides about people, needs an impact assessment before it runs (Art. 35).')}
                </Intro>
            )}
        >
            <DataTable<DpiaRow & RowLike>
                columns={columns}
                rows={rows}
                rowKey={(r) => r.agentId}
                loading={loading}
                isMobile={isMobile}
                ariaLabel={t('compliance.rail_dpia', 'DPIA')}
                testId="dpia-table"
                empty={(
                    <EmptyState
                        icon={ShieldCheck}
                        title={t('compliance.dpia_empty_title', 'No agent needs a DPIA')}
                        message={t('compliance.dpia_empty', 'Nothing here processes personal data at a scale that triggers Art. 35 — the check re-evaluates this on every run.')}
                    />
                )}
                renderRow={(r, ctx) => (
                    <TableRow
                        columns={ctx.columns}
                        accent={accentOf(r.status)}
                        selected={String(openId) === String(r.agentId)}
                        onClick={() => openRow(r)}
                        testId={`dpia-row-${r.agentId}`}
                    >
                        <TableCell column={ctx.columns[0]}>
                            <span className="flex flex-col gap-0.5 min-w-0">
                                <span className="font-medium text-[var(--ui-text)] truncate">{r.agentName}</span>
                                {r.riskReason && (
                                    <span className={cx(TABLE_FOLDED_ONLY[900], 'text-[var(--ui-text-subtle)] [overflow-wrap:anywhere]', TEXT_SM)} data-testid={`dpia-reason-line-${r.agentId}`}>
                                        {r.riskReason}
                                    </span>
                                )}
                            </span>
                        </TableCell>
                        <TableCell column={ctx.columns[1]}>
                            <span className="text-[var(--ui-text-muted)] [overflow-wrap:anywhere]">{r.riskReason || '—'}</span>
                        </TableCell>
                        <TableCell column={ctx.columns[2]}>
                            <DpiaPill dpia={r.dpia} testId={`dpia-status-${r.agentId}`} />
                        </TableCell>
                    </TableRow>
                )}
                renderCard={(r) => (
                    <button type="button" onClick={() => openRow(r)} className={cx('w-full min-w-0 text-left flex flex-col items-start gap-1 rounded-[var(--ui-radius-md)]', FOCUS_RING)} data-testid={`dpia-card-${r.agentId}`}>
                        <span className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{r.agentName}</span>
                        {r.riskReason && <span className={cx('text-[var(--ui-text-subtle)] [overflow-wrap:anywhere]', TEXT_SM)}>{r.riskReason}</span>}
                        <DpiaPill dpia={r.dpia} testId={`dpia-card-status-${r.agentId}`} />
                    </button>
                )}
            />
        </RegisterLayout>
    );
}
