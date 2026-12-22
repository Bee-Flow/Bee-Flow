import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { inspectContainer, explainContainer, debianStillUnfixed } from './container-release-gate.mjs';
const image = `ghcr.io/bee-flow/guard@sha256:${'a'.repeat(64)}`;
const report = { SchemaVersion: 2, ArtifactName: image, Results: [{ Class: 'os-pkgs', Vulnerabilities: [{ Severity: 'HIGH', VulnerabilityID: 'CVE-2026-1', PkgName: 'mount', InstalledVersion: '2.41.5' }] }] };
const entry = { id: 'CVE-2026-1', images: ['guard'], packages: ['mount'], debianTracker: { source: 'util-linux', release: 'trixie' },
    expires: '2099-01-01', reviewedAt: '2026-10-28', reason: 'No fixed trixie build', reachability: 'mount is removed from the image' };
const tracker = trixie => ({ 'util-linux': { 'CVE-2026-1': { releases: { trixie } } } });
const noDsa = { status: 'open', urgency: 'not yet assigned', nodsa: 'Minor issue', nodsa_reason: '' };

test('a Debian-tracked exception holds while trixie has no fix and no DSA', () => {
    for (const trixie of [noDsa, { status: 'open', nodsa: 'Minor issue; wait for upstream', nodsa_reason: 'postponed' }, { status: 'open', nodsa_reason: 'ignored' }]) {
        assert.equal(debianStillUnfixed(tracker(trixie), entry), true);
        assert.deepEqual(inspectContainer(report, image, [entry], undefined, { debianTracker: tracker(trixie) }), { total: 1, unreviewed: 0, fixedUpstream: [], open: [] });
    }
});
test('a Debian fix or a planned DSA ends the exception before its expiry date', () => {
    for (const trixie of [{ status: 'resolved', fixed_version: '2.41.6-0+deb13u1' }, { ...noDsa, fixed_version: '2.41.6-0+deb13u1' }, { status: 'open', urgency: 'high' }]) {
        assert.deepEqual(inspectContainer(report, image, [entry], undefined, { debianTracker: tracker(trixie) }), { total: 1, unreviewed: 1, fixedUpstream: ['CVE-2026-1'], open: ['CVE-2026-1 mount 2.41.5'] });
    }
});
test('without tracker data, or for a CVE the tracker does not know, a tracked exception does not hold', () => {
    assert.equal(inspectContainer(report, image, [entry]).unreviewed, 1);
    assert.equal(inspectContainer(report, image, [entry], undefined, { debianTracker: {} }).unreviewed, 1);
    assert.equal(inspectContainer(report, image, [{ ...entry, debianTracker: { source: 'util-linux' } }], undefined, { debianTracker: tracker(noDsa) }).unreviewed, 1);
});
test('the tracker never extends an exception past its expiry or outside its scope', () => {
    const debianTracker = tracker(noDsa);
    assert.equal(inspectContainer(report, image, [{ ...entry, expires: '2000-01-01' }], undefined, { debianTracker }).unreviewed, 1);
    assert.equal(inspectContainer(report, image, [{ ...entry, images: ['server'] }], undefined, { debianTracker }).unreviewed, 1);
    assert.equal(inspectContainer(report, image, [{ ...entry, packages: ['login'] }], undefined, { debianTracker }).unreviewed, 1);
});
test('an exception without debianTracker ignores the tracker', () => {
    const { debianTracker: _unused, ...plain } = entry;
    assert.equal(inspectContainer(report, image, [plain]).unreviewed, 0);
    assert.deepEqual(inspectContainer(report, image, [plain], undefined, { debianTracker: tracker({ status: 'resolved', fixed_version: '1' }) }).fixedUpstream, []);
});

const openssl = version => ({ Severity: 'HIGH', VulnerabilityID: 'CVE-2026-2', PkgName: 'openssl', InstalledVersion: version });
const opensslReport = version => ({ SchemaVersion: 2, ArtifactName: image, Results: [{ Class: 'os-pkgs', Vulnerabilities: [openssl(version)] }] });
const review = { id: 'CVE-2026-2', images: ['guard'], packages: ['openssl'], versions: ['3.5.9'],
    expires: '2026-12-09', reviewedAt: '2026-12-02', reason: 'No fixed trixie build', reachability: 'QUIC is not used' };
const today = '2026-12-02';

test('a note says why the existing reviews of an open CVE do not hold here', () => {
    const exceptions = [review, { ...review, images: ['server'], versions: ['3.5.7'] }, { ...review, versions: ['3.5.7'], expires: '2026-11-30' }];
    assert.deepEqual(inspectContainer(opensslReport('3.5.7'), image, exceptions, today).open, ['CVE-2026-2 openssl 3.5.7']);
    assert.deepEqual(explainContainer(opensslReport('3.5.7'), image, exceptions, today).why,
        { 'CVE-2026-2 openssl 3.5.7': ['reviewed at 3.5.9 only', 'reviewed for server', 'review expired on 2026-11-30'] });
});
test('a CVE nobody reviewed gets an empty note', () => {
    assert.deepEqual(explainContainer(opensslReport('3.5.9'), image, [], today).why, { 'CVE-2026-2 openssl 3.5.9': [] });
});
test('a covering review that expires within the warning window is listed, a later one is not', () => {
    assert.deepEqual(explainContainer(opensslReport('3.5.9'), image, [review], today), { why: {}, expiring: [{ id: 'CVE-2026-2', expires: '2026-12-09', days: 7 }] });
    assert.deepEqual(explainContainer(opensslReport('3.5.9'), image, [{ ...review, expires: '2026-12-10' }], today).expiring, []);
    // Two reviews cover the finding: the one that lasts longest decides.
    assert.deepEqual(explainContainer(opensslReport('3.5.9'), image, [review, { ...review, expires: '2027-03-01' }], today).expiring, []);
});
test('the notes never change the verdict', () => {
    for (const [version, exceptions] of [['3.5.9', [review]], ['3.5.7', [review]], ['3.5.9', [{ ...review, expires: '2026-12-01' }]], ['3.5.9', []]]) {
        const verdict = inspectContainer(opensslReport(version), image, exceptions, today);
        const notes = explainContainer(opensslReport(version), image, exceptions, today);
        assert.deepEqual(Object.keys(notes.why), verdict.open);
    }
});

test('a scan without an OS package result is refused, so an OS the scanner does not know never passes blind', () => {
    const blind = { SchemaVersion: 2, ArtifactName: image, Results: [{ Class: 'lang-pkgs', Target: 'Node.js', Vulnerabilities: [] }] };
    assert.throws(() => inspectContainer(blind, image, []), /no OS package result/);
});

const { accepted } = JSON.parse(readFileSync(new URL('../.github/security/container-exceptions.json', import.meta.url), 'utf8'));

test('the December dpkg and SQLite reviews require the exact runtime, package and Debian status', () => {
    const reviews = accepted.filter(e => e.reviewedAt === '2026-12-17' && ['dpkg', 'sqlite3'].includes(e.debianTracker?.source));
    for (const id of ['CVE-2026-91094', 'CVE-2026-119586', 'CVE-2026-119374', 'CVE-2026-119379']) {
        const dpkg = id === 'CVE-2026-91094';
        const source = dpkg ? 'dpkg' : 'sqlite3';
        const finding = { Severity: 'HIGH', VulnerabilityID: id, PkgName: dpkg ? 'dpkg' : 'libsqlite3-0', InstalledVersion: dpkg ? '1.22.22' : '3.46.1-7+deb13u2' };
        const status = trixie => ({ [source]: { [id]: { releases: { trixie } } } });
        const check = ({ service = 'guard', user = 'app', change = {}, runtimeVerified = true, debianTracker = status(noDsa), date = '2026-12-17' } = {}) => {
            const ref = image.replace('/guard@', '/' + service + '@');
            const scan = { ...report, ArtifactName: ref, Metadata: { ImageConfig: { config: { User: user } } },
                Results: [{ Class: 'os-pkgs', Vulnerabilities: [{ ...finding, ...change }] }] };
            return inspectContainer(scan, ref, reviews, date, { runtimeVerified, debianTracker }).unreviewed;
        };
        assert.equal(check(), 0, id);
        assert.equal(check({ service: 'classify' }), 0, id);
        assert.equal(check({ service: 'server', user: 'node' }), dpkg || id === 'CVE-2026-119586' ? 0 : 1, id);
        for (const mismatch of [{ service: 'agent-hub' }, { user: 'node' }, { user: 'root' }, { runtimeVerified: false },
            { change: { PkgName: 'other' } }, { change: { InstalledVersion: 'other' } }, { debianTracker: null },
            { debianTracker: status({ ...noDsa, fixed_version: 'fixed' }) }, { date: '2027-01-17' }]) {
            assert.equal(check(mismatch), 1, id);
        }
    }
});

test('the Noble feed discrepancy only covers the patched browser packages for one week', () => {
    const ref = image.replace('/guard@', '/pwt-runner@');
    const check = (version, date = '2026-12-17', runtimeVerified = true) => {
        const findings = ['login', 'passwd'].map(PkgName => ({ Severity: 'HIGH', VulnerabilityID: 'CVE-2026-150246', PkgName, InstalledVersion: version }));
        const scan = { ...report, ArtifactName: ref, Metadata: { ImageConfig: { config: { User: 'pwuser' } } },
            Results: [{ Class: 'os-pkgs', Vulnerabilities: findings }] };
        return inspectContainer(scan, ref, accepted, date, { runtimeVerified }).unreviewed;
    };
    const patched = '1:4.13+dfsg1-4ubuntu3.4';
    assert.equal(check(patched), 0);
    assert.equal(check('1:4.13+dfsg1-4ubuntu3.2'), 2);
    assert.equal(check(patched, '2026-12-25'), 2);
    assert.equal(check(patched, '2026-12-17', false), 2);
});

test('FTS5 reviews require separate server and Guard checks while Debian has no fix', () => {
    for (const id of ['CVE-2026-154739', 'CVE-2026-154740']) {
        const ref = image.replace('/guard@', '/server@');
        const finding = { Severity: 'HIGH', VulnerabilityID: id, PkgName: 'libsqlite3-0', InstalledVersion: '3.46.1-7+deb13u2' };
        const check = ({ target = ref, user = 'node', change = {}, runtimeVerified = true, status = noDsa, date = '2026-12-21' } = {}) => {
            const scan = { ...report, ArtifactName: target, Metadata: { ImageConfig: { config: { User: user } } },
                Results: [{ Class: 'os-pkgs', Vulnerabilities: [{ ...finding, ...change }] }] };
            const debianTracker = { sqlite3: { [id]: { releases: { trixie: status } } } };
            return inspectContainer(scan, target, accepted, date, { runtimeVerified, debianTracker }).unreviewed;
        };
        assert.equal(check(), 0, id);
        const guard = { target: image, user: 'app', date: '2026-12-22' };
        assert.equal(check(guard), 0, id);
        assert.equal(check({ ...guard, date: '2026-12-21' }), 1, id);
        assert.equal(check({ ...guard, target: image.replace('/guard@', '/classify@') }), 1, id);
        assert.equal(check({ ...guard, target: ref }), 1, id);
        assert.equal(check({ ...guard, user: 'node' }), 1, id);
        for (const mismatch of [{ user: 'root' }, { runtimeVerified: false }, { status: null },
            { change: { InstalledVersion: 'other' } }, { change: { PkgName: 'other' } }, { date: '2027-01-04' },
            { status: { ...noDsa, fixed_version: 'fixed' } }, { status: { status: 'open' } }]) {
            assert.equal(check({ ...guard, ...mismatch }), 1, id);
            assert.equal(check(mismatch), 1, id);
        }
    }
});

test('the Buildx name generator review only covers the checked server plugin', () => {
    const target = 'usr/libexec/docker/cli-plugins/docker-buildx';
    const server = image.replace('/guard@', '/server@');
    const finding = { Severity: 'HIGH', VulnerabilityID: 'CVE-2026-92543',
        PkgName: 'github.com/docker/docker', InstalledVersion: 'v28.5.2+incompatible' };
    const check = ({ ref = server, user = 'node', path = target, change = {}, runtimeVerified = true, day = '2026-12-22' } = {}) => {
        const scan = { ...report, ArtifactName: ref, Metadata: { ImageConfig: { config: { User: user } } },
            Results: [{ Class: 'os-pkgs' }, { Target: path, Class: 'lang-pkgs', Vulnerabilities: [{ ...finding, ...change }] }] };
        return inspectContainer(scan, ref, accepted, day, { runtimeVerified }).unreviewed;
    };
    assert.equal(check(), 0);
    for (const mismatch of [{ ref: image }, { path: 'usr/bin/docker' }, { path: 'usr/bin/dockerd' },
        { user: 'root' }, { runtimeVerified: false }, { day: '2026-12-21' }, { day: '2026-12-31' },
        { change: { PkgName: 'github.com/moby/moby/v2' } }, { change: { InstalledVersion: 'other' } },
        { change: { PkgName: 'promzard', VulnerabilityID: 'CVE-2026-127109', InstalledVersion: '4.0.0' } }]) {
        assert.equal(check(mismatch), 1);
    }
});

test('glibc reviews only cover the two checked images until Debian provides a fix or plans a DSA', () => {
    const id = 'CVE-2026-146838';
    for (const [service, account] of [['server', 'node'], ['guard', 'app']]) {
        const check = ({ target = service, user = account, runtimeVerified = true, status = noDsa,
            packages = ['libc6', 'libc-bin'], version = '2.41-12+deb13u6', date = '2026-12-22' } = {}) => {
            const ref = image.replace('/guard@', '/' + target + '@');
            const findings = packages.map(PkgName => ({ Severity: 'HIGH', VulnerabilityID: id, PkgName, InstalledVersion: version }));
            const scan = { ...report, ArtifactName: ref, Metadata: { ImageConfig: { config: { User: user } } },
                Results: [{ Class: 'os-pkgs', Vulnerabilities: findings }] };
            const debianTracker = { glibc: { [id]: { releases: { trixie: status } } } };
            return inspectContainer(scan, ref, accepted, date, { runtimeVerified, debianTracker }).unreviewed;
        };
        assert.equal(check(), 0, service);
        assert.equal(check({ packages: ['locales'] }), 1);
        for (const mismatch of [{ target: 'classify' }, { user: 'root' }, { user: account === 'node' ? 'app' : 'node' },
            { version: '2.41-12+deb13u5' }, { runtimeVerified: false }, { status: null }, { status: { status: 'open' } },
            { status: { ...noDsa, fixed_version: 'fixed' } }, { date: '2026-12-21' }, { date: '2027-01-04' }]) {
            assert.equal(check(mismatch), 2, service);
        }
    }
});

test('the Transformers serving review requires the pinned Guard image without the CLI', () => {
    const finding = { Severity: 'HIGH', VulnerabilityID: 'CVE-2026-145808', PkgName: 'transformers', InstalledVersion: '5.16.1' };
    const check = ({ service = 'guard', user = 'app', change = {}, runtimeVerified = true, date = '2026-12-22' } = {}) => {
        const ref = image.replace('/guard@', '/' + service + '@');
        const scan = { ...report, ArtifactName: ref, Metadata: { ImageConfig: { config: { User: user } } },
            Results: [{ Class: 'os-pkgs' }, { Class: 'lang-pkgs', Vulnerabilities: [{ ...finding, ...change }] }] };
        return inspectContainer(scan, ref, accepted, date, { runtimeVerified }).unreviewed;
    };
    assert.equal(check(), 0);
    for (const mismatch of [{ service: 'classify' }, { service: 'server' }, { user: 'root' }, { runtimeVerified: false },
        { date: '2026-12-21' }, { date: '2027-01-04' }, { change: { InstalledVersion: '5.16.2' } },
        { change: { PkgName: 'gliner' } }, { change: { VulnerabilityID: 'CVE-2026-1' } }]) {
        assert.equal(check(mismatch), 1);
    }
});
