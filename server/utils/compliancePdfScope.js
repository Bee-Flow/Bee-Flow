// @typecheck strict
/** @typedef {import('./compliancePdf').ComplianceReportData} ReportData */
/** @typedef {import('./pdfKit').PdfDoc} PdfDoc */
/** @typedef {{kv: (doc: PdfDoc, label: string, value: string) => void, heading: (doc: PdfDoc, title: string) => void}} ScoreWriter */

/**
 * @param {PdfDoc} doc
 * @param {ReportData} data
 * @param {ScoreWriter['kv']} kv
 */
function writeLegacyScores(doc, data, kv) {
    kv(doc, 'GDPR', `${data.gdpr?.score ?? '—'} / 100`);
    kv(doc, 'EU AI Act', `${data.aia?.score ?? '—'} / 100`);
    if (data.iso && (data.iso.total ?? 0) > 0) kv(doc, 'ISO 27001', `${data.iso.score ?? '—'} / 100`);
}

/** @param {PdfDoc} doc @param {ReportData} data @param {ScoreWriter} helpers */
function writeHistoricalScores(doc, data, { kv, heading }) {
    const historical = Object.entries(data.historicalFrameworks || {});
    if (!historical.length) return;
    heading(doc, 'Historical framework scores');
    for (const [id, point] of historical) {
        kv(doc, data.labels?.[id] || id, `${point.score ?? 'Unscored'} · ${assessmentDate(point.captured_at)}`);
    }
}

/** @param {PdfDoc} doc @param {ReportData} data @param {ScoreWriter} helpers */
function writeFrameworkScores(doc, data, helpers) {
    const { kv } = helpers;
    if (!data.activeRegulations) return writeLegacyScores(doc, data, kv);
    if (!data.activeRegulations.length) kv(doc, 'Current scope', 'No active frameworks');
    for (const [id, score] of Object.entries(data.frameworkScores || {})) {
        kv(doc, data.labels?.[id] || id, score?.score == null ? 'No current score' : `${score.score} / 100`);
    }
    writeHistoricalScores(doc, data, helpers);
}

/** @param {import('./compliancePdf').DocDate} value */
function assessmentDate(value) {
    if (value == null) return 'Date unavailable';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toISOString();
}

/** @param {import('./compliancePdf').ComplianceRow} row */
function reportRowDetails(row) {
    const refs = row.refs
        ? row.refs.map(entry => [entry.regulation, entry.ref].filter(Boolean).join(' ')).join(', ')
        : row.article && `Art. ${row.article}`;
    return [refs, row.severity, row.verification, row.scope_id, row.run_at && assessmentDate(row.run_at)]
        .filter(Boolean).join(' · ');
}

/** @param {import('./compliancePdf').ComplianceReportData['overall']} overall */
function overallScoreText(overall) {
    if (overall?.score == null) return 'No current score';
    return `${overall.score} / 100   (${overall.pass ?? 0} pass · ${overall.warn ?? 0} warn · ${overall.fail ?? 0} fail · ${overall.na ?? 0} n/a)`;
}

module.exports = { writeFrameworkScores, reportRowDetails, overallScoreText };
