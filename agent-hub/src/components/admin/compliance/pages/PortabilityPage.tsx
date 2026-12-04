import { useEffect, useMemo } from 'react';
import { ArrowLeftRight, Check, TriangleAlert, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { DataTableContext, RowLike, TableColumn } from '@/components/shared/DataTable';
import DataTable, { TableRow, TableCell } from '@/components/shared/DataTable';
import type { Tone } from '@/components/shared/statusTone';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { PAGE_FRAME, ReadFailed } from './audits/auditForms';
import { API, asArray } from '@/api/complianceApi';
import useResource from '../data/useResource';
import type { SetHeaderActions } from './audits/useHeaderPrimary';

interface ExportRoute {
    method: string;
    path: string;
}

/** One row of GET /portability (compliance/dataPortability/exportRegistry.js `coverageMatrix`). */
export interface PortabilityRow extends RowLike {
    kind: string;
    label_key: string;
    /** null when the count could not be read: renders nothing, never a 0. */
    held: number | null;
    held_scope: 'org' | 'platform';
    route: ExportRoute | null;
    extra_routes?: ExportRoute[];
    render_only?: (ExportRoute & { formats?: string[] }) | null;
    formats?: string[];
    scope: 'per-item' | 'bulk';
    mounted: boolean;
    gap_key: string | null;
}

interface RouteLine extends ExportRoute {
    role: 'primary' | 'extra' | 'render_only';
}

/**
 * PortabilityPage — the Data Act export matrix (Art. 30 / Art. 23; CHECK-CATALOGUE §4.1).
 *
 * One row per kind of data the platform holds for this organisation, from
 * `GET /api/compliance/portability` (server/compliance/dataPortability/exportRegistry.js →
 * `coverageMatrix`):
 *
 *   { kind, label_key, held: number|null, held_scope: 'org'|'platform',
 *     route: { method, path } | null, extra_routes: [{method,path}],
 *     render_only: { method, path, formats } | null, formats: string[],
 *     scope: 'per-item'|'bulk', mounted: boolean, gap_key: string|null }
 *
 * The five kinds WITHOUT a portable route (agents, knowledge bases, conversations,
 * AI webpages, form submissions) are the point of the page, not an accident: they
 * render in error ink with the product-gap note the registry carries. A declared
 * route that is not mounted any more is the same red — the matrix is an honest
 * inventory, never a marketing table.
 *
 * `held` is `null` when the count could not be read (an unprovisioned table):
 * that renders nothing, never a `0`.
 */

/** Pure: the tone one matrix row wears. A missing route and a broken route are both red. */
export function rowTone(row: PortabilityRow | null | undefined): Tone {
    if (!row) return 'neutral';
    if (!row.route) return 'error';
    if (!row.mounted) return 'error';
    return 'success';
}

/** Pure: is this kind portable today? (a route that exists AND is mounted) */
export function isPortable(row: PortabilityRow | null | undefined) {
    return !!(row && row.route && row.mounted);
}

/** Pure: `{ portable, total, held }` over the matrix; `null` until it is loaded. */
export function coverageSummary(rows: PortabilityRow[] | null | undefined) {
    if (!Array.isArray(rows)) return null;
    return {
        total: rows.length,
        portable: rows.filter(isPortable).length,
        held: rows.filter(r => typeof r.held === 'number' && r.held > 0).length,
    };
}

/** Pure: every route the row declares, flattened for the route cell. */
export function routeLines(row: PortabilityRow | null | undefined) {
    const out: RouteLine[] = [];
    if (row?.route) out.push({ ...row.route, role: 'primary' });
    for (const r of row?.extra_routes || []) out.push({ ...r, role: 'extra' });
    if (row?.render_only) out.push({ method: row.render_only.method, path: row.render_only.path, role: 'render_only' });
    return out;
}

const MONO = cx('font-mono', TEXT_XS);
/** A served route in success ink, a missing one in error ink. */
const MOUNTED_INK = 'text-[var(--success-ink)]';
const GAP_INK = 'text-[var(--error-ink)]';
/** A route line: the render-only one is the quieter. */
const routeInk = (role?: string) => (role === 'render_only' ? 'text-[var(--ui-text-subtle)]' : 'text-[var(--ui-text-muted)]');
const FORMAT_CHIP = cx('px-1.5 py-px rounded-full border border-[var(--ui-border)] text-[var(--ui-text-muted)]', TEXT_XS);

export default function PortabilityPage(props: { isMobile?: boolean; setHeaderActions?: SetHeaderActions }) {
    const { isMobile = false, setHeaderActions } = props;
    const { t } = useTranslation();
    const res = useResource(`${API}/portability`, { parse: (b) => asArray(b) });
    const rows: PortabilityRow[] | null = res.data;
    const summary = useMemo(() => coverageSummary(rows), [rows]);

    useEffect(() => {
        setHeaderActions?.({ portabilityCoverage: summary, onRefreshPortability: res.refresh });
        return () => setHeaderActions?.({});
    }, [setHeaderActions, summary, res.refresh]);

    const columns: TableColumn[] = [
        { id: 'kind', width: '1fr', label: t('compliance.pf_col_kind', 'Kind of data') },
        { id: 'held', width: '84px', align: 'right', label: t('compliance.pf_col_held', 'Held') },
        { id: 'route', width: '2fr', label: t('compliance.pf_col_route', 'Export route') },
        { id: 'formats', width: '150px', label: t('compliance.pf_col_formats', 'Formats'), foldBelow: 1180 },
        { id: 'mounted', width: '90px', label: t('compliance.pf_col_mounted', 'Served') },
        { id: 'scope', width: '96px', label: t('compliance.pf_col_scope', 'Scope'), foldBelow: 1180 },
    ];

    if (res.failed && rows === null) {
        return (
            <div className={cx('h-full min-h-0 overflow-y-auto', PAGE_FRAME)} data-testid="portability-page-failed">
                <ReadFailed>
                    {t('compliance.pf_read_failed', 'The export matrix could not be read.')}
                </ReadFailed>
            </div>
        );
    }

    return (
        <div className={cx('h-full min-h-0 overflow-y-auto', PAGE_FRAME)} data-testid="portability-page">
            {/* The coverage is said twice already: the header pill and the
                table's footer sentence. The intro only explains the matrix. */}
            <section
                className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] px-4 py-3 flex items-start gap-3"
                data-testid="pf-intro"
            >
                <ArrowLeftRight className="size-4 text-[var(--ui-text-muted)] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0 flex flex-col gap-1">
                    <h2 className="m-0 font-semibold text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('compliance.pf_title', 'Data Act export matrix')}</h2>
                    <p className="m-0 text-[var(--ui-text-muted)]">
                        {t('compliance.pf_intro', 'Art. 30 asks that a customer can take their data along when they switch: every kind this platform holds, in a structured, commonly used, machine-readable format. A kind without a working export route is a gap in the exit procedure — it is listed here, not hidden.')}
                    </p>
                </div>
            </section>

            <DataTable
                columns={columns}
                rows={rows || []}
                loading={rows === null}
                isMobile={isMobile}
                rowKey={(r) => r.kind}
                ariaLabel={t('compliance.pf_title', 'Data Act export matrix')}
                testId="pf-table"
                renderCard={(row: PortabilityRow) => {
                    const gap = !row.route;
                    return (
                        <div className="w-full min-w-0 flex flex-col gap-1" data-testid="pf-card" data-kind={row.kind}>
                            <span className="flex items-center gap-2 min-w-0">
                                <span className={cx('font-medium truncate', TEXT_MD)} data-testid="pf-kind" data-kind={row.kind}>{t(row.label_key, row.kind)}</span>
                                {typeof row.held === 'number' && <span className={cx('tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)} data-testid="pf-held">{row.held}</span>}
                            </span>
                            {row.held_scope === 'platform' && (
                                <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>{t('compliance.pf_scope_platform', 'platform-wide, not per organisation')}</span>
                            )}
                            {gap ? (
                                <span className={cx('flex items-start gap-1.5 min-w-0', TEXT_SM, GAP_INK)} data-testid="pf-gap">
                                    <TriangleAlert className="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                    <span>
                                        <b className="font-semibold">{t('compliance.pf_no_route', 'No export route')}</b>
                                        {row.gap_key ? <>{' · '}<span className="font-normal">{t(row.gap_key, '')}</span></> : null}
                                    </span>
                                </span>
                            ) : routeLines(row).map(r => (
                                <span
                                    key={`${r.method} ${r.path}`}
                                    className={cx(MONO, 'truncate', routeInk(r.role))}
                                    data-testid={r.role === 'render_only' ? 'pf-route-render-only' : 'pf-route'}
                                    title={`${r.method} ${r.path}`}
                                >
                                    {r.method} {r.path}
                                    {r.role === 'render_only' && <span> · {t('compliance.pf_render_only', 'renders, does not migrate')}</span>}
                                </span>
                            ))}
                            <span className={cx('flex items-center gap-2 flex-wrap', TEXT_XS)}>
                                {row.route ? (
                                    <span
                                        className={cx('inline-flex items-center gap-1 font-medium', row.mounted ? MOUNTED_INK : GAP_INK)}
                                        data-testid="pf-mounted"
                                        data-mounted={row.mounted ? 'true' : 'false'}
                                    >
                                        {row.mounted ? <Check className="size-3.5" aria-hidden="true" /> : <X className="size-3.5" aria-hidden="true" />}
                                        {row.mounted ? t('compliance.pf_mounted_yes', 'yes') : t('compliance.pf_mounted_no', 'not served')}
                                    </span>
                                ) : (
                                    <span className="text-[var(--ui-text-subtle)]" data-testid="pf-mounted" data-mounted="none">—</span>
                                )}
                                <span className="text-[var(--ui-text-muted)]">{row.scope === 'bulk' ? t('compliance.pf_scope_bulk', 'in bulk') : t('compliance.pf_scope_item', 'per item')}</span>
                                {row.formats?.length ? (
                                    <span className="flex flex-wrap gap-1" data-testid="pf-formats">
                                        {row.formats.map(f => (
                                            <span key={f} className={FORMAT_CHIP}>{f}</span>
                                        ))}
                                    </span>
                                ) : null}
                            </span>
                        </div>
                    );
                }}
                renderRow={(row: PortabilityRow, ctx: DataTableContext) => {
                    const tone = rowTone(row);
                    const gap = !row.route;
                    return (
                        <TableRow
                            key={row.kind}
                            columns={ctx.columns}
                            accent={tone === 'success' ? null : tone}
                            testId="pf-row"
                        >
                            <TableCell column={ctx.columns[0]} className="min-w-0">
                                <div className="flex flex-col gap-0.5 min-w-0">
                                    <span className="font-medium truncate" data-testid="pf-kind" data-kind={row.kind}>{t(row.label_key, row.kind)}</span>
                                    {row.held_scope === 'platform' && (
                                        <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>{t('compliance.pf_scope_platform', 'platform-wide, not per organisation')}</span>
                                    )}
                                </div>
                            </TableCell>
                            <TableCell column={ctx.columns[1]} align="right" className="tabular-nums text-[var(--ui-text-muted)]">
                                {typeof row.held === 'number' ? <span data-testid="pf-held">{row.held}</span> : <span className="text-[var(--ui-text-subtle)]">—</span>}
                            </TableCell>
                            <TableCell column={ctx.columns[2]} className="min-w-0">
                                <div className="flex flex-col gap-0.5 min-w-0">
                                    {gap && (
                                        <div className={cx('flex items-start gap-1.5 min-w-0', GAP_INK)} data-testid="pf-gap">
                                            <TriangleAlert className="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                            <span>
                                                <b className="font-semibold">{t('compliance.pf_no_route', 'No export route')}</b>
                                                {row.gap_key ? <>{' · '}<span className="font-normal">{t(row.gap_key, '')}</span></> : null}
                                            </span>
                                        </div>
                                    )}
                                    {routeLines(row).map(r => (
                                        <span
                                            key={`${r.method} ${r.path}`}
                                            className={cx(MONO, 'truncate', routeInk(r.role))}
                                            data-testid={r.role === 'render_only' ? 'pf-route-render-only' : 'pf-route'}
                                            title={`${r.method} ${r.path}`}
                                        >
                                            {r.method} {r.path}
                                            {r.role === 'render_only' && <span> · {t('compliance.pf_render_only', 'renders, does not migrate')}</span>}
                                        </span>
                                    ))}
                                </div>
                            </TableCell>
                            <TableCell column={ctx.columns[3]} className="min-w-0">
                                {row.formats?.length ? (
                                    <span className="flex flex-wrap gap-1" data-testid="pf-formats">
                                        {row.formats.map(f => (
                                            <span key={f} className={FORMAT_CHIP}>{f}</span>
                                        ))}
                                    </span>
                                ) : (
                                    <span className="text-[var(--ui-text-subtle)]">—</span>
                                )}
                            </TableCell>
                            <TableCell column={ctx.columns[4]}>
                                {row.route ? (
                                    <span
                                        className={cx('inline-flex items-center gap-1 font-medium', TEXT_SM, row.mounted ? MOUNTED_INK : GAP_INK)}
                                        data-testid="pf-mounted"
                                        data-mounted={row.mounted ? 'true' : 'false'}
                                    >
                                        {row.mounted ? <Check className="size-3.5" aria-hidden="true" /> : <X className="size-3.5" aria-hidden="true" />}
                                        {row.mounted ? t('compliance.pf_mounted_yes', 'yes') : t('compliance.pf_mounted_no', 'not served')}
                                    </span>
                                ) : (
                                    <span className="text-[var(--ui-text-subtle)]" data-testid="pf-mounted" data-mounted="none">—</span>
                                )}
                            </TableCell>
                            <TableCell column={ctx.columns[5]} className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {row.scope === 'bulk' ? t('compliance.pf_scope_bulk', 'in bulk') : t('compliance.pf_scope_item', 'per item')}
                            </TableCell>
                        </TableRow>
                    );
                }}
                footer={summary ? (
                    <div className={cx('px-4 py-2 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="pf-footer">
                        {t('compliance.pf_footer', '{portable} of {total} kinds have a working export route. The gaps are product work, tracked with the Data Act checks — the exit procedure describes them honestly until they close.', summary)}
                    </div>
                ) : null}
            />
        </div>
    );
}
