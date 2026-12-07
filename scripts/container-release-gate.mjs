/**
 * Container release gate: fail when the scan of an immutable image reports a high or critical
 * finding that no valid exception with a dated reachability review covers.
 *
 *   node scripts/container-release-gate.mjs <container-scan.json> <image@sha256:...>
 *
 * The exceptions are .github/security/container-exceptions.json and the accepted entries of
 * audit-baseline.json. Run by the release workflows and image-scan.yml.
 *
 * Besides the verdict it says, per finding without a review, why the reviews of that CVE that do
 * exist do not hold here (another image, another package version, expired), and it warns about the
 * reviews this image relies on that expire within REVIEW_WARN_DAYS. Those notes never change the
 * verdict: inspectContainer alone decides it.
 */
import fs from 'node:fs';
import { isEntryPoint } from './entry-point.mjs';
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const REVIEW_WARN_DAYS = 7;
const DAY_MS = 86_400_000;

// An exception with `debianTracker: { source, release }` holds only while the Debian security
// tracker (https://security-tracker.debian.org/tracker/data/json) still lists the CVE as open in
// that release without a fix and without a DSA (no-dsa, postponed or ignored). The moment Debian
// ships a fix the exception stops counting, so the gate turns red and the image gets rebuilt
// instead of waiting for the expiry date. No tracker data means the exception does not hold.
export function debianStillUnfixed(tracker, entry) {
    const { source, release } = entry.debianTracker || {};
    const status = typeof source === 'string' && typeof release === 'string' ? tracker?.[source]?.[entry.id]?.releases?.[release] : undefined;
    return status?.status === 'open' && !status.fixed_version
        && (Boolean(status.nodsa) || ['postponed', 'ignored'].includes(status.nodsa_reason));
}

// Every condition an exception must meet to cover a finding, in the order a note names the first
// one that fails. An exception covers a finding only when its id matches and all of these hold.
/** @type {Array<[keyof typeof NOTES, (entry: any, finding: any, context: any) => unknown]>} */
const CONDITIONS = [
    ['image', (e, _f, c) => e.images?.includes(c.service)],
    ['package', (e, f) => (!e.package || e.package === f.PkgName) && (!e.packages || e.packages.includes(f.PkgName))],
    ['version', (e, f) => !e.versions || e.versions.includes(f.InstalledVersion)],
    ['path', (e, f) => (!e.pathPrefix || f.PkgPath?.startsWith(e.pathPrefix)) && (!e.scanTarget || f.scanTarget === e.scanTarget)],
    ['user', (e, _f, c) => !e.requiredUser || c.user === e.requiredUser],
    ['runtime', (e, _f, c) => !e.runtimeCheck || c.runtimeVerified],
    ['debian', (e, _f, c) => !e.debianTracker || debianStillUnfixed(c.debianTracker, e)],
    ['expires', (e, _f, c) => validDate(e.expires) && e.expires >= c.today],
    ['reviewedAt', (e, _f, c) => validDate(e.reviewedAt) && e.reviewedAt <= c.today],
    ['text', e => typeof e.reason === 'string' && e.reason.trim() && typeof e.reachability === 'string' && e.reachability.trim()],
];
const list = values => (values || []).filter(Boolean).join(', ');
const NOTES = {
    image: e => `reviewed for ${list(e.images) || 'no image'}`,
    package: e => `reviewed for package ${list(e.packages || [e.package])}`,
    version: e => `reviewed at ${list(e.versions)} only`,
    path: () => 'reviewed for another path in the image',
    user: e => `holds only while the image runs as ${e.requiredUser}`,
    runtime: e => `holds only once ${e.runtimeCheck} passes on this image`,
    debian: () => 'Debian lists a fix or a DSA (or the tracker data is missing)',
    expires: e => `review expired on ${e.expires}`,
    reviewedAt: e => `review date ${e.reviewedAt} is invalid or in the future`,
    text: () => 'review has no reason or reachability text',
};

/** The first condition `entry` fails for `finding`, or null when it covers the finding. */
function mismatch(entry, finding, context) {
    if (entry.id !== finding.VulnerabilityID) return 'id';
    for (const [key, holds] of CONDITIONS) if (!holds(entry, finding, context)) return key;
    return null;
}

function readScan(report, image, today, { runtimeVerified = false, debianTracker = null } = {}) {
    if (report?.SchemaVersion !== 2 || !Array.isArray(report.Results) || report.ArtifactName !== image || !/@sha256:[0-9a-f]{64}$/.test(image)) throw new Error('Invalid or incomplete immutable container scan');
    // A scanner that does not know the image's OS reports no os-pkgs result at all, and with it no
    // findings: that would pass blind. Every image we release has an OS layer, so its absence is an error.
    if (!report.Results.some(result => result.Class === 'os-pkgs')) throw new Error('The scan has no OS package result: the scanner does not know this image\'s OS');
    const findings = report.Results.flatMap(result => (result.Vulnerabilities || []).filter(v => ['HIGH','CRITICAL'].includes(v.Severity)).map(v => ({ ...v, scanTarget: result.Target })));
    const service = image.split('@')[0].split('/').at(-1);
    return { findings, context: { service, today, runtimeVerified, debianTracker, user: report.Metadata?.ImageConfig?.config?.User } };
}
const findingLine = f => `${f.VulnerabilityID} ${f.PkgName} ${f.InstalledVersion}`;

export function inspectContainer(report, image, exceptions = [], today = new Date().toISOString().slice(0, 10), { runtimeVerified = false, debianTracker = null } = {}) {
    const { findings, context } = readScan(report, image, today, { runtimeVerified, debianTracker });
    const unreviewed = findings.filter(finding => !exceptions.some(entry => mismatch(entry, finding, context) === null));
    // Exception ids are public (they are in this repo), so naming the ones Debian has fixed leaks nothing.
    const fixedUpstream = [...new Set(exceptions.filter(entry => entry.debianTracker && entry.images?.includes(context.service)
        && findings.some(f => f.VulnerabilityID === entry.id) && !debianStillUnfixed(debianTracker, entry)).map(entry => entry.id))];
    // Named so a red gate says what to fix; the ids, packages and versions come from the public scan.
    const open = [...new Set(unreviewed.map(findingLine))];
    return { total: findings.length, unreviewed: unreviewed.length, fixedUpstream, open };
}

/**
 * Notes for the people who act on the verdict; never part of it.
 *   why:      per open finding line, why each existing review of that CVE does not hold here
 *             (an empty list: no review of that CVE anywhere)
 *   expiring: the reviews that cover a finding in this image and expire within warnDays
 */
export function explainContainer(report, image, exceptions = [], today = new Date().toISOString().slice(0, 10), options = {}, warnDays = REVIEW_WARN_DAYS) {
    const { findings, context } = readScan(report, image, today, options);
    const why = new Map();
    const expiring = new Map();
    for (const finding of findings) {
        const reviews = exceptions.filter(entry => entry.id === finding.VulnerabilityID).map(entry => [entry, mismatch(entry, finding, context)]);
        const covering = reviews.filter(([, failed]) => failed === null).map(([entry]) => entry);
        if (covering.length) {
            // While more than one review covers the finding, the one that lasts longest decides.
            const last = covering.reduce((a, b) => (a.expires >= b.expires ? a : b));
            const days = Math.round((Date.parse(last.expires) - Date.parse(today)) / DAY_MS);
            if (days <= warnDays) expiring.set(`${last.id} ${last.expires}`, { id: last.id, expires: last.expires, days });
            continue;
        }
        const line = findingLine(finding);
        why.set(line, [...new Set([...(why.get(line) || []), ...reviews.map(([entry, failed]) => NOTES[failed](entry))])]);
    }
    const byDate = [...expiring.values()].sort((a, b) => a.expires.localeCompare(b.expires) || a.id.localeCompare(b.id));
    return { why: Object.fromEntries(why), expiring: byDate };
}

const markdownCell = text => text.replaceAll('|', '\\|');
function summaryMarkdown(service, result, notes) {
    const lines = [`### Container gate: ${service}`, '', `${result.total} high/critical findings, ${result.unreviewed} without a valid reachability review.`, ''];
    if (result.open.length) {
        lines.push('| Without a review | Why the existing reviews do not hold here |', '|---|---|');
        for (const line of result.open) lines.push(`| ${markdownCell(line)} | ${markdownCell((notes.why[line] || []).join('; ') || 'no review of this CVE yet')} |`);
        lines.push('');
    }
    if (notes.expiring.length) {
        lines.push(`Reviews this image relies on that expire within ${REVIEW_WARN_DAYS} days:`, '');
        for (const { id, expires, days } of notes.expiring) lines.push(`- ${id}: ${expires} (${days < 0 ? 'expired' : `in ${days} days`})`);
        lines.push('');
    }
    return `${lines.join('\n')}\n`;
}

function main() {
    const [file, image] = process.argv.slice(2);
    const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
    const exceptions = [...read('.github/security/container-exceptions.json').accepted, ...(read('.github/security/audit-baseline.json').accepted || [])];
    const trackerFile = process.env.DEBIAN_TRACKER_JSON;
    const debianTracker = trackerFile && fs.existsSync(trackerFile) ? read(trackerFile) : null;
    if (!debianTracker) console.log('Debian security tracker data unavailable: Debian-tracked exceptions do not hold');
    const options = { runtimeVerified: process.env.CONTAINER_RUNTIME_VERIFIED === 'true', debianTracker };
    const scan = read(file);
    const result = inspectContainer(scan, image, exceptions, undefined, options);
    const notes = explainContainer(scan, image, exceptions, undefined, options);
    if (debianTracker && result.fixedUpstream.length) console.log(`Debian now lists a fix or a DSA for: ${result.fixedUpstream.join(', ')}; rebuild on the fixed packages and drop the exception`);
    console.log(`Container release gate: ${result.total} high/critical findings, ${result.unreviewed} without a valid reachability review`);
    for (const line of result.open) {
        console.log(`  without a review: ${line}`);
        for (const note of notes.why[line]?.length ? notes.why[line] : ['no review of this CVE yet']) console.log(`      ${note}`);
    }
    const service = image.split('@')[0].split('/').at(-1);
    // A workflow command: GitHub shows it as an annotation on the run, also while the job is green.
    for (const { id, expires, days } of notes.expiring) console.log(`::warning title=Container review expires soon::${service}: the review of ${id} expires on ${expires} (${days < 0 ? 'expired' : `in ${days} days`})`);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryMarkdown(service, result, notes));
    if (result.unreviewed) process.exitCode = 1;
}
if (isEntryPoint(import.meta.url)) main();
