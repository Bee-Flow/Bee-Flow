/**
 * Vite 8 production build for the sealed React frame. The root contains only this revision's
 * file names for Vite's native glob transform. The plugin supplies all bytes from the snapshot,
 * including scoped CSS Modules, JSON and local assets. A missed import is fatal.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { build, normalizePath, type Plugin } from 'vite';
import type { RolldownOutput } from 'rolldown';
import { ENTRY, homeOf, joinTreePath, projectImport } from '../../../shared/appCode/build.mjs';
import { assetMedia, asAssetUrl } from '../projectFiles.mts';
import { prepareVisualFiles } from '../visualSource.mts';
import { checkSources } from './sourceGate.mts';
import { problem, ProjectError, type Diagnostic, type Files, type ViteInput, type ViteOutput } from './project.mts';

const BASE = normalizePath(process.cwd());
const ROOT = BASE + '/app';
const ENTRY_ID = ROOT + '/' + ENTRY;
type Managed = { name: string; file: string };
type Graph = { files: Map<string, string>; packages: Map<string, Managed>; edges: Map<string, string[]> };

function moduleId(file: string): string {
    const suffix = assetMedia(file) || file.endsWith('.css') ? '.js' : '';
    return `${homeOf(file) ? BASE : ROOT}/${file}${suffix}`;
}

function entrySource(input: ViteInput): string {
    return Object.keys(input.entries).sort().map((name) => {
        const file = input.entries[name];
        if (!Object.hasOwn(input.files, file)) throw new ProjectError(problem(file, `The entry file of ${name} is missing.`, 'BF2002'));
        return `export { default as ${JSON.stringify(name)} } from ${JSON.stringify('./' + file)};`;
    }).join('\n') || 'export {};';
}

/** A reviewed package can import only its own ESM files. It never names a server module. */
function vendorId(graph: Graph, name: string, file: string | null): string {
    if (!file || !/\.m?js$/.test(file) || file.includes('\\') || file.includes(':')) throw new ProjectError(problem('', `Invalid module in ${name}.`));
    const id = `${BASE}/vendor/${name}/${file}`;
    graph.packages.set(id, { name, file });
    return id;
}

function resolve(input: ViteInput, graph: Graph, spec: string, importer?: string) {
    if (!importer && spec === ENTRY_ID) return ENTRY_ID;
    const vendor = graph.packages.get(importer || '');
    if (vendor) return vendorId(graph, vendor.name, joinTreePath(vendor.file, spec));
    const from = importer ? graph.files.get(importer) : undefined;
    if (!from) throw new ProjectError(problem('', 'Unrecognized importer in this project.'));
    // Vite resolves aliases while expanding a glob, then emits root-relative imports.
    if (spec.startsWith('@/') && spec.includes('*')) return ROOT + spec.slice(1);
    const request = spec.startsWith('/') ? '@' + spec : spec;
    const target = projectImport(input, from, request);
    if ('error' in target) throw new ProjectError(problem(from, target.error));
    if (!target.external) return moduleId(target.id);
    if (Object.hasOwn(input.vendors, target.id)) return vendorId(graph, target.id, input.vendors[target.id]);
    return target;
}

function moduleSource(input: ViteInput, graph: Graph, id: string): string {
    const vendor = graph.packages.get(id);
    if (vendor) return readFileSync(path.resolve(import.meta.dirname, '../../../node_modules', vendor.name, vendor.file), 'utf8');
    const file = graph.files.get(id);
    if (!file) throw new ProjectError(problem('', 'Vite requested a file outside this project.'));
    if (file === ENTRY) return entrySource(input);
    const source = input.files[file];
    if (assetMedia(file)) return `export default ${JSON.stringify(asAssetUrl(file, source))};`;
    if (file.endsWith('.css')) return file.endsWith('.module.css') ? `export default ${JSON.stringify(input.classes[file])};` : 'export {};';
    return source;
}

function plugin(input: ViteInput, graph: Graph, out: ViteOutput, topLevelAwait: ReadonlyMap<string, Diagnostic>): Plugin {
    const visit = (id: string, seen: Set<string>) => {
        if (seen.has(id)) return;
        seen.add(id);
        const file = graph.files.get(id);
        if (!file) return;
        const deps = graph.edges.get(id) ?? [];
        for (const dep of deps) visit(dep, seen);
        if (file === ENTRY) return;
        if (file.endsWith('.css')) out.styles.push(file);
        const names = deps.map((dep) => graph.files.get(dep) ?? graph.packages.get(dep)?.name ?? dep);
        const own = names.filter((name) => Object.hasOwn(input.files, name) || input.packages.includes(name));
        if (own.length) out.imports[file] = [...new Set(own)].sort();
    };
    return {
        name: 'beeflow:project',
        enforce: 'pre',
        resolveId(spec, importer) {
            try { return resolve(input, graph, spec, importer); }
            catch (err) {
                if (err instanceof ProjectError) out.diagnostics.push(err.diagnostic);
                throw err;
            }
        },
        load(id) {
            const file = graph.files.get(id);
            if (file && file !== ENTRY) {
                const diagnostic = topLevelAwait.get(file);
                if (diagnostic) {
                    out.diagnostics.push(diagnostic);
                    throw new ProjectError(diagnostic);
                }
                out.transformed.push(file);
            }
            return moduleSource(input, graph, id);
        },
        generateBundle() {
            for (const id of graph.files.keys()) {
                const info = this.getModuleInfo(id);
                if (info) graph.edges.set(id, [...info.importedIds, ...info.dynamicallyImportedIds]);
            }
            visit(ENTRY_ID, new Set());
        },
    };
}

function collect(result: RolldownOutput, input: ViteInput, out: ViteOutput) {
    const expected = new Set(result.output.filter((item) => item.type === 'chunk').map((item) => item.fileName));
    for (const name of input.packages) if (!Object.hasOwn(input.vendors, name)) expected.add(name);
    for (const item of result.output) {
        if (item.type === 'asset' && item.fileName.endsWith('.map')) {
            out.maps[item.fileName] = Buffer.from(item.source).toString('utf8');
        } else if (item.type === 'chunk' && [...item.imports, ...item.dynamicImports].every((id) => expected.has(id))) {
            out.chunks[item.fileName] = item.code;
        } else throw new ProjectError(problem('', 'Vite produced an asset or dependency outside the project manifest.'));
    }
}

function recordError(error: unknown, graph: Graph, out: ViteOutput): void {
    if (error instanceof ProjectError) throw error;
    if (out.diagnostics.length) return;
    const at = (error as { loc?: { file?: string; line?: number; column?: number } }).loc;
    const file = graph.files.get(at?.file ?? '') ?? '';
    out.diagnostics.push({ ...problem(file, 'Vite could not build this module. Check the imports and exported names.'), line: at?.line ?? 0, col: (at?.column ?? 0) + 1 });
}

export async function buildProject(input: ViteInput): Promise<ViteOutput> {
    const topLevelAwait = checkSources(input);
    const visual = prepareVisualFiles(input.files, input.components);
    const out: ViteOutput = { chunks: {}, maps: {}, imports: {}, transformed: [], styles: [], catalog: '', diagnostics: visual.diagnostics };
    if (out.diagnostics.length) return out;
    const graph: Graph = { files: new Map([[ENTRY_ID, ENTRY]]), packages: new Map(), edges: new Map() };
    for (const file of Object.keys(input.files)) graph.files.set(moduleId(file), file);
    try {
        const result = await build({
            configFile: false, envDir: false, publicDir: false, root: ROOT, logLevel: 'silent',
            mode: 'production', css: { postcss: { plugins: [] } }, server: { hmr: false },
            plugins: [plugin({ ...input, files: visual.files }, graph, out, topLevelAwait), react()],
            build: {
                lib: { entry: ENTRY_ID, formats: ['cjs'], fileName: () => 'entry.js' },
                write: false, sourcemap: 'hidden', target: 'es2022', modulePreload: false,
                minify: false, cssCodeSplit: false, reportCompressedSize: false,
                rolldownOptions: { output: { exports: 'named', chunkFileNames: '[name]-[hash].js', dynamicImportInCjs: false } },
            },
        });
        for (const chunk of Array.isArray(result) ? result : [result]) {
            if ('output' in chunk) collect(chunk, input, out);
        }
        if (!out.chunks['entry.js']) throw new ProjectError(problem('', 'Vite did not emit the project entry.'));
        out.transformed.sort();
        out.catalog = visual.bundledCatalog(out.transformed, out.imports);
    } catch (error) {
        recordError(error, graph, out);
    }
    return out;
}
