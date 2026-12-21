/**
 * Compile styles without filesystem resolution. Lightning CSS returns every resource as a
 * placeholder. Resolve it from the pinned input alone, including @imports and CSS Modules'
 * composed classes. Its class map supplies both the Vite loader and TypeScript declarations.
 */
import { transform, type CSSModuleExports, type Dependency } from 'lightningcss';
import { projectImport } from '../../../shared/appCode/build.mjs';
import { assetMedia, asAssetUrl } from '../projectFiles.mts';
import { problem, ProjectError, type Files, type Project, type Style, type Styles, type StyleOutput } from './project.mts';

type Context = { project: Project; styles: Styles; visiting: Set<string> };
type Sheet = { file: string; ctx: Context; include: string[]; imports: Set<string> };

function resolve(sheet: Sheet, url: string, style: boolean): string {
    const { file, ctx } = sheet;
    const relative = url.startsWith('.') || url.startsWith('@') ? url : `./${url}`;
    const found = projectImport(ctx.project, file, relative);
    if ('error' in found || found.external || url.startsWith('/') || (style ? !found.id.endsWith('.css') : !assetMedia(found.id))) {
        throw new ProjectError(problem(file, `Cannot find "${url}" in the project. Use a local ${style ? 'stylesheet' : 'image or font'} file.`, 'BF2101'));
    }
    sheet.imports.add(found.id);
    return found.id;
}

function readStyle(sheet: Sheet, url: string) {
    return compileSheet(sheet.ctx, resolve(sheet, url, true));
}

function styleDependency(sheet: Sheet, dep: Extract<Dependency, { type: 'import' }>): void {
    let css = readStyle(sheet, dep.url).css;
    if (dep.media) css = `@media ${dep.media}{\n${css}\n}`;
    if (dep.supports) css = `@supports ${dep.supports}{\n${css}\n}`;
    sheet.include.push(css);
}

function localResource(sheet: Sheet, url: string): string {
    // An SVG paint server or clipping path in this very document.
    if (url.startsWith('#')) return url;
    const hash = url.indexOf('#');
    const file = resolve(sheet, hash > 0 ? url.slice(0, hash) : url, false);
    const suffix = hash > 0 ? url.slice(hash) : '';
    return asAssetUrl(file, sheet.ctx.project.files[file]) + suffix;
}

function resolveUrls(sheet: Sheet, css: string, deps: Dependency[]): string {
    for (const dep of deps) {
        if (dep.type === 'import') styleDependency(sheet, dep);
        if (dep.type !== 'url') continue;
        const quoted = JSON.stringify(localResource(sheet, dep.url));
        css = css.replaceAll(JSON.stringify(dep.placeholder), () => quoted);
    }
    return css;
}

function classMap(sheet: Sheet, exported: CSSModuleExports): Files {
    const result: Files = Object.create(null);
    for (const key of Object.keys(exported).sort()) {
        const entry = exported[key];
        const names = [entry.name];
        for (const ref of entry.composes) {
            if (ref.type !== 'dependency') { names.push(ref.name); continue; }
            const other = readStyle(sheet, ref.specifier);
            if (!Object.hasOwn(other.classes, ref.name)) {
                throw new ProjectError(problem(sheet.file, `"${ref.specifier}" has no class "${ref.name}".`, 'BF2102'));
            }
            if (!sheet.include.includes(other.css)) sheet.include.push(other.css);
            names.push(other.classes[ref.name]);
        }
        result[key] = names.join(' ');
    }
    return result;
}

function compileSheet(ctx: Context, file: string): Style {
    if (Object.hasOwn(ctx.styles, file)) return ctx.styles[file];
    if (ctx.visiting.has(file)) throw new ProjectError(problem(file, 'This stylesheet imports itself, directly or through another stylesheet.', 'BF2103'));
    ctx.visiting.add(file);
    try {
        const sheet: Sheet = { file, ctx, include: [], imports: new Set() };
        const css = transform({
            filename: file, code: Buffer.from(ctx.project.files[file]), analyzeDependencies: true,
            cssModules: file.endsWith('.module.css') ? { pattern: 'bf_[hash]_[local]' } : false,
        });
        const own = resolveUrls(sheet, Buffer.from(css.code).toString('utf8'), css.dependencies ?? []);
        const classes = classMap(sheet, css.exports ?? {});
        const compiled = { css: [...sheet.include, own].join('\n'), classes, imports: [...sheet.imports].sort() };
        ctx.styles[file] = compiled;
        return compiled;
    } catch (err) {
        if (err instanceof ProjectError) throw err;
        const diagnostic = problem(file, 'Invalid CSS. Check this stylesheet and its imports.', 'BF2100');
        const loc = (err as { loc?: { line?: number; column?: number } }).loc;
        throw new ProjectError({ ...diagnostic, line: loc?.line || 1, col: loc?.column || 1 });
    } finally {
        ctx.visiting.delete(file);
    }
}

export function compileStyles(project: Project): StyleOutput {
    const ctx: Context = { project, styles: {}, visiting: new Set() };
    for (const file of Object.keys(project.files).sort()) if (file.endsWith('.css')) compileSheet(ctx, file);
    return { styles: ctx.styles, diagnostics: [] };
}
