#!/usr/bin/env node
/**
 * Generate the names-only index for Admin → Server settings and its operator
 * guide from the server inventory and the reviewed settings catalogue.
 * Run npm run gen:server-settings after adding a variable or changing a limit.
 * No running server, database, local .env file or installed packages needed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { inventory, readsOf } from './env-inventory.mjs';
import { isEntryPoint } from './entry-point.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeRequire = createRequire(import.meta.url);
const { settings } = nodeRequire('../server/config/serverSettings/catalog.mts');
const examples = {
    deployment: ['.env.example', 'server/.env.example', '.env.selfhost.example', '.env.sidecars.example', 'agent-hub/.env.example'],
    sidecars: ['guard-service/.env.example', 'classify-service/.env.example'],
    connector: ['nextcloud-connector/.env.example'],
    tooling: ['e2e/.env.example'],
};
// Scan only published deployment files. A checkout can also have private Compose overrides.
const composeFiles = [
    'docker-compose.yml', 'docker-compose.dev.yml', 'docker-compose.docker-socket.override.yml',
    'docker-compose.from-registry.yml', 'docker-compose.hub.local.yml', 'docker-compose.security.override.yml',
    'docker-compose.shared-sidecars.override.yml', 'docker-compose.sidecars.yml',
];
const providers = new Set(['MISTRAL_API_KEY', 'SCALEWAY_API_KEY', 'IONOS_API_KEY', 'EUGPT_API_KEY']);
const retrieval = new Set([
    'AZURE_RERANKER_ENDPOINT', 'AZURE_RERANKER_KEY', 'AZURE_RERANKER_MODEL', 'SERPER_API_KEY',
    'WEB_SEARCH_DEFAULT_RESULTS', 'WEB_SEARCH_DEFAULT_PAGES', 'WEB_SEARCH_DEFAULT_PAGE_CHARS',
]);

export function templateNames(text) {
    return Array.from(text.matchAll(/^\s*#?\s*(?:export\s+)?([A-Z][A-Z_0-9]*)\s*=/gm), m => m[1]);
}

export function composeNames(text) {
    return Array.from(text.replace(/^\s*#.*$/gm, '').matchAll(/(?<!\$)\$\{([A-Z][A-Z_0-9]*)\b/g), m => m[1]);
}

/** A Settings(BaseSettings) field maps to the class prefix + its uppercase name. */
export function sidecarNames(text) {
    const prefix = /env_prefix["']?\s*[:=]\s*["']([A-Z_]+)["']/.exec(text)?.[1];
    if (!prefix) return [];
    return Array.from(text.matchAll(/^    ([a-z_]\w*)\s*:/gm), m => prefix + m[1].toUpperCase());
}

function extraSources() {
    const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
    const inputs = [];
    for (const [group, files] of Object.entries(examples)) {
        for (const file of files) inputs.push({ group, file, names: templateNames(read(file)) });
    }
    for (const file of composeFiles) inputs.push({ group: 'deployment', file, names: composeNames(read(file)) });
    for (const file of ['guard-service/app/config.py', 'classify-service/app/config.py']) {
        inputs.push({ group: 'sidecars', file, names: sidecarNames(read(file)) });
    }
    const include = (group, file) => inputs.push({ group, file, names: readsOf(read(file)).map(v => v.name) });
    include('clients', 'mobile/app.config.ts');
    include('tooling', 'agent-hub/vite.config.js');
    const directories = {
        connector: 'nextcloud-connector/src',
        clients: 'desktop/src',
        modules: 'hub-module-sdk/modules/security_scan/server/src',
    };
    for (const [group, dir] of Object.entries(directories)) {
        for (const rel of fs.readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' }).sort()) {
            if (!/\.[cm]?[jt]s$/.test(rel) || /\.(test|spec|d)\.[cm]?[jt]s$/.test(rel)) continue;
            include(group, dir + '/' + rel.split(path.sep).join('/'));
        }
    }
    return inputs;
}

function category({ name, files }) {
    if (providers.has(name)) return 'providers';
    if (retrieval.has(name)) return 'retrieval';
    return files.every(f => f.startsWith('scripts/')) ? 'tooling' : 'server';
}

/** Keep source locations for maintainers. Only public, static names go into the server image. */
export function collect(variables = inventory(root), extra = extraSources(), editable = settings) {
    const entries = new Map(variables.map(v => [v.name, { group: category(v), files: v.files.map(f => 'server/' + f) }]));
    for (const { name, group } of editable.values()) {
        const entry = entries.get(name);
        if (!entry || entry.group !== 'server') throw new Error('Missing or conflicting server setting ' + name);
        entry.group = group;
    }
    for (const { group, file, names } of extra) {
        for (const name of names) {
            if (!entries.has(name)) entries.set(name, { group, files: [] });
            const { files } = entries.get(name);
            if (!files.includes(file)) files.push(file);
        }
    }
    /** @type {Record<string, string[]>} */
    const reference = {};
    for (const name of [...entries.keys()].sort()) {
        if (!editable.has(name)) (reference[entries.get(name).group] ??= []).push(name);
    }
    return { entries, reference };
}

/** The operator guide shows raw numbers in the units the environment accepts. */
export function unitOf(name) {
    if (name === 'STUDIO_WH_PARTS_ANALYZE_SHARE' || name === 'STUDIO_WH_PARTS_MAX_SHARE') return '%';
    const units = {
        BYTES: 'bytes', KB: 'KB', MB: 'MB', PCT: '%', MS: 'ms',
        SEC: 's', SECONDS: 's', MINUTES: 'min', H: 'h', HOURS: 'h', DAYS: 'days',
    };
    return units[name.split('_').at(-1)] ?? '';
}

function guide() {
    const en = nodeRequire('../server/i18n/defaults/en/server_settings.js');
    const label = key => {
        const text = en['server_settings.' + key];
        if (!text) throw new Error('Missing server setting label for ' + key);
        return text.replaceAll('|', '\\|');
    };
    const lines = [
        '---', 'title: Server settings', '---', '',
        '{/* Generated by scripts/gen-server-settings.mjs. Edit the catalogue and its English labels. */}', '',
        '# Server settings', '',
        'Platform administrators can open **Admin → Server → Server settings**. Changes affect every organisation on the server.', '',
        'For external assistants, open **Admin → Server → MCP access**. Integrations are on by default. Enable App Studio and Automations separately, or open **Advanced** for the website editor. Review existing tokens before enabling a server. Turning it off blocks requests and keeps tokens intact. Organisation policy, licence and token permissions still apply.', '',
        '**General** has six controls for meeting notes, document templates, paper size, file size limits, chat usage and web search results. The limits below a choice update as you select it. Expand the change summary to compare individual values and check which ones need a restart. Save to apply the selected changes together or cancel to discard them.', '',
        'A **Custom** label means that the saved values differ from the available choices. They stay in place until you change that control. Use the sliders beside a group to adjust its limits individually.', '',
        'In **Advanced**, choose a topic or search by purpose or variable name. Open a setting and expand **Technical details** to see its variable name. **Installation** lists names managed outside this page. Review changes carefully when shortening a retention period. Deleted records cannot be restored by resetting a setting.', '',
        'A saved dashboard value takes precedence over the [environment](./env.md). Reset removes that override and uses the environment again, or the built-in default if unset. Bee Flow stores these changes in the configuration database. The deployment files stay untouched.', '',
        '“Next use” applies to new work on the current server. Other replicas refresh every 30 seconds. For “Restart”, restart every server replica after saving. The dashboard shows the state of the replica answering the request. Existing work can keep the values it started with.', '',
        'These ranges apply to dashboard input. For numeric switches, 0 means off and 1 means on. Other choices are shown in the order used by the API, starting at index 0. Other limits, such as a proxy upload limit or an organisation policy, can still apply.', '',
        'The dashboard also lists names used by the deployment, supporting services, desktop and mobile clients, optional modules and scripts. These entries never include values. Manage credentials in the appropriate provider screen or in the deployment. Keep boot secrets and database connection settings in the deployment.', '',
    ];
    let lastGroup;
    for (const s of settings.values()) {
        if (lastGroup !== s.group) {
            if (lastGroup) lines.push('');
            lines.push('## ' + label('group.' + s.group), '',
                '| Variable | Purpose | Default | Range | Applies |', '|---|---|---:|---|---|');
            lastGroup = s.group;
        }
        const meaning = s.zero ? ' (0 = ' + label('zero.' + s.zero) + ')' : '';
        const range = s.options ? s.options.join(' / ') : s.min + ' – ' + s.max + meaning;
        const fallback = s.options?.[s.defaultValue] ?? s.defaultValue;
        lines.push('| `' + s.name + '` | ' + label('var.' + s.name) + ' | ' + [fallback, unitOf(s.name)].filter(v => v !== '').join(' ')
            + ' | ' + range + ' | ' + (s.restart ? 'Restart' : 'Next use') + ' |');
    }
    return lines.join('\n') + '\n';
}

function main(check) {
    const { reference, entries } = collect();
    const outputs = [
        ['server/config/serverSettings/reference.generated.json', JSON.stringify(reference, null, 2) + '\n'],
        ['docs/docs/self-hosting/server-settings.md', guide()],
    ];
    for (const [file, text] of outputs) {
        const dest = path.join(root, file);
        if (fs.existsSync(dest) && fs.readFileSync(dest, 'utf8') === text) continue;
        if (check) {
            console.error('Stale ' + file + '. Run npm run gen:server-settings');
            process.exitCode = 1;
        } else fs.writeFileSync(dest, text);
    }
    console.log(entries.size + ' names, ' + settings.size + ' editable in Server settings');
}

if (isEntryPoint(import.meta.url)) main(process.argv.includes('--check'));
