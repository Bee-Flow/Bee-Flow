/**
 * A content-addressed project is delivered atomically. Each Vite chunk is a static factory in
 * the artifact (no eval, code URLs or browser fetches). Its local require closes over this
 * revision's registry and module cache, so delayed imports cannot cross a version change.
 * Styles are carried separately at the end for CSS-only editor updates.
 */
import { sha256Of } from '../../stores/studioAppCode/codeStore.mts';
export { readProjectBundle, intactProject } from '../../stores/studioAppCode/treeContent.mts';
import { assetMedia } from './projectFiles.mts';
import { outputLimit } from './projectCompiler.mts';
import { problem, type Files, type Styles, type ViteOutput } from './compiler/project.mts';

type Kind = 'chunk' | 'style' | 'asset';
type Resource = { kind: Kind; sha256: string; bytes: number };
type ManifestIdentity = { buildId: string; treeHash: string; toolchain: string; dependencies: Files; libraries: Files; revisions: Files };
type ProjectManifest = ManifestIdentity & {
    version: 1;
    bundle: string;
    files: Record<string, Resource>;
    imports: Record<string, string[]>;
    transformed: string[];
    checked: string[];
};
type PackageInput = ManifestIdentity & {
    project: Files;
    checked: string[];
    styles: Styles;
    out: ViteOutput;
    external: string[];
};

function resource(kind: Kind, content: string | Buffer): Resource {
    return { kind, sha256: sha256Of(content), bytes: Buffer.byteLength(content) };
}

function assetBytes(file: string, value: string): Buffer {
    return file.endsWith('.svg') ? Buffer.from(value) : Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
}

function projectResources(input: PackageInput, css: string): Record<string, Resource> {
    const files: Record<string, Resource> = {};
    for (const name of Object.keys(input.out.chunks).sort()) files['chunks/' + name] = resource('chunk', input.out.chunks[name]);
    if (css) files['styles/project.css'] = resource('style', css);
    for (const file of Object.keys(input.project).sort()) {
        if (assetMedia(file)) files['assets/' + file] = resource('asset', assetBytes(file, input.project[file]));
    }
    return files;
}

/** Indexed source map: each section starts on the first line of the matching chunk. */
function factories(out: ViteOutput) {
    const lines: string[] = ['(function(frameRequire){', '"use strict";', 'const factories = Object.freeze({'];
    const sections = [];
    let line = lines.length;
    for (const name of Object.keys(out.chunks).sort()) {
        const code = out.chunks[name];
        const raw = out.maps[name + '.map'];
        if (raw) sections.push({ offset: { line: line + 1, column: 0 }, map: JSON.parse(raw) as unknown });
        lines.push(`${JSON.stringify('./' + name)}:function(module,exports,require){`, code, '},');
        line += code.split('\n').length + 2;
    }
    return { source: lines.join('\n'), map: JSON.stringify({ version: 3, file: 'app-code.js', sections }) };
}

function assemble(input: PackageInput, css: string) {
    const { source, map } = factories(input.out);
    const styles = css ? `\n/*__bf_styles_base64__:${Buffer.from(css).toString('base64')}*/` : '';
    const code = `${source}
});
const modules = Object.create(null);
const allowed = ${JSON.stringify(input.external)};
function load(id) {
    if (allowed.includes(id)) return frameRequire(id);
    if (!Object.hasOwn(factories,id)) throw new Error("Unknown project module.");
    if (modules[id]) return modules[id].exports;
    const record = modules[id] = { exports: {} };
    try { factories[id](record, record.exports, load); }
    catch (error) { delete modules[id]; throw error; }
    return record.exports;
}
module.exports = load("./entry.js");
})(require);${styles}${input.out.catalog}`;
    return { code, map };
}

export function projectArtifacts(input: PackageInput) {
    const { project, styles, checked, out, external, ...identity } = input;
    const css = out.styles.map((file) => styles[file].css).join('\n');
    const { code, map } = assemble(input, css);
    const imports = { ...out.imports };
    for (const [file, style] of Object.entries(styles)) if (style.imports.length) imports[file] = style.imports;
    const manifest: ProjectManifest = {
        version: 1, ...identity, bundle: sha256Of(code), files: projectResources(input, css),
        imports, transformed: out.transformed, checked,
    };
    const text = JSON.stringify(manifest);
    const max = outputLimit();
    if (Buffer.byteLength(code) + Buffer.byteLength(map) + Buffer.byteLength(text) > max) {
        return { error: problem('', `This build exceeds ${max} bytes (STUDIO_APP_CODE_BUILD_OUTPUT_BYTES). Reduce the size of the project assets.`, 'BF2007') };
    }
    return { code, map, manifest: text, imports };
}
