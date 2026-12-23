import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Images that need no root at run time declare an unprivileged USER in their
// final stage. scripts/check-release-container.sh checks the built image; this
// catches a Dockerfile change before any image is built.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Runtime instructions, including any stages inherited by FROM. */
function finalStage(relPath, target) {
    const instructions = readFileSync(join(root, relPath), 'utf8')
        .replace(/\\\n/g, ' ')
        .split('\n')
        .map(l => l.trim())
        .filter(l => l && !l.startsWith('#'))
        .map(l => { const m = /^(\w+)\s+(.*)$/.exec(l); return m ? [m[1].toUpperCase(), m[2]] : [l.toUpperCase(), '']; });
    const named = new Map();
    let stage = [];
    for (const [keyword, value] of instructions) {
        if (keyword === 'FROM') {
            const [parent, alias] = value.split(/\s+AS\s+/i);
            stage = [...(named.get(parent) ?? [])];
            if (alias) named.set(alias, stage);
        }
        stage.push([keyword, value]);
    }
    if (!target) return stage;
    assert.ok(named.has(target), 'missing runtime target ' + target);
    return named.get(target);
}

/** The user the final stage runs as ('root' when it never sets one). */
function runtimeUser(relPath) {
    const users = finalStage(relPath).filter(([k]) => k === 'USER').map(([, v]) => v.trim());
    return users.at(-1) ?? 'root';
}

test('the Playwright runner image runs as pwuser', () => {
    assert.equal(runtimeUser('server/pwt-runner/Dockerfile'), 'pwuser');
});

test('the connector image ships su-exec for harp-start.sh to drop root', () => {
    for (const target of ['slim', 'runtime']) {
        const runs = finalStage('nextcloud-connector/Dockerfile', target).filter(([k]) => k === 'RUN').map(([, v]) => v);
        assert.ok(runs.some(r => /apk add\b.*\bsu-exec\b/.test(r)), 'missing su-exec in ' + target);
    }
});

test('the document converter image runs as node and starts the wrapper, not an office process', () => {
    assert.equal(runtimeUser('office-render/Dockerfile'), 'node');
    const stage = finalStage('office-render/Dockerfile');
    const cmd = stage.filter(([k]) => k === 'CMD').map(([, v]) => v).at(-1);
    assert.equal(cmd, '["node", "src/main.mjs"]');
    const install = stage.filter(([k]) => k === 'RUN').map(([, v]) => v).find(r => r.includes('apt-get install'));
    assert.match(install, /--no-install-recommends/);
    for (const pkg of ['libreoffice-core-nogui', 'libreoffice-writer-nogui', 'libreoffice-calc-nogui', 'libreoffice-impress-nogui']) {
        assert.ok(install.includes(pkg), pkg);
    }
    assert.ok(!/default-jre|openjdk|python3-uno|libreoffice-(base|math|gtk|qt|help|l10n)/.test(install.split('dpkg-query')[0]), 'only the headless office packages are installed');
});
