// Build a standalone Nextcloud package. No product files or credentials belong here.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const meta = readFileSync(join(root, 'appinfo/info.xml'), 'utf8')
if (!meta.includes('<version>' + version + '</version>')) throw new Error('Package and Nextcloud versions differ')
const directory = join(root, 'release')
const archive = join(directory, 'beeflow_link-' + version + '.tar.gz')
mkdirSync(directory, { recursive: true })
const stage = mkdtempSync(join(tmpdir(), 'beeflow-link-'))
const app = join(stage, 'beeflow_link')
try {
    for (const name of ['appinfo', 'css', 'img', 'js/session.js', 'js/files.js', 'lib', 'templates', 'LICENSE', 'README.md']) {
        cpSync(join(root, name), join(app, name), { recursive: true })
    }
    const notices = new Map()
    for (const pkg of ['@nextcloud/files', '@nextcloud/router', 'vue', '@vue/runtime-core', '@vue/runtime-dom', '@vue/reactivity', '@vue/shared']) {
        const license = readFileSync(join(root, 'node_modules', pkg, 'LICENSE'), 'utf8')
        notices.set(license, [...(notices.get(license) || []), pkg])
    }
    writeFileSync(join(app, 'THIRD-PARTY-NOTICES.txt'), [...notices]
        .map(([license, pkgs]) => pkgs.join(', ') + '\n\n' + license).join('\n'))
    function normalize(path) {
        chmodSync(path, 0o755)
        for (const entry of readdirSync(path, { withFileTypes: true })) {
            if (entry.isDirectory()) normalize(join(path, entry.name))
            else if (entry.isFile()) chmodSync(join(path, entry.name), 0o644)
            else throw new Error('Unexpected non-file in package')
        }
    }
    normalize(app)
    execFileSync('tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner',
        '-czf', archive, '-C', stage, 'beeflow_link'])
    const sha = createHash('sha256').update(readFileSync(archive)).digest('hex')
    writeFileSync(archive + '.sha256', sha + '  ' + basename(archive) + '\n')
    console.log(archive)
} finally {
    rmSync(stage, { recursive: true, force: true })
}
