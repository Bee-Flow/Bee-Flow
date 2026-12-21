/** The complete data protocol of the isolated build steps. No store or installation settings. */
export type Files = Record<string, string>;
export interface Project {
    files: Files;
    packages: string[];
    libraries: string[];
}
export interface Diagnostic {
    file: string;
    line: number;
    col: number;
    code: string;
    source: string;
    message: string;
}

export interface Style {
    css: string;
    classes: Files;
    imports: string[];
}
export type Styles = Record<string, Style>;
export interface StyleInput extends Project { kind: 'style' }
export interface StyleOutput { styles: Styles; diagnostics: Diagnostic[] }

export interface ViteInput extends Project {
    kind: 'vite';
    entries: Files;
    components: unknown;
    classes: Record<string, Files>;
    vendors: Files;
}
export interface ViteOutput {
    chunks: Files;
    maps: Files;
    imports: Record<string, string[]>;
    transformed: string[];
    styles: string[];
    catalog: string;
    diagnostics: Diagnostic[];
}

export function problem(file: string, message: string, code = 'BF2001'): Diagnostic {
    return { file, line: file ? 1 : 0, col: file ? 1 : 0, code, source: 'bundle', message: message.slice(0, 600) };
}

/** A controlled, project-relative diagnostic is the only worker exception safe to return. */
export class ProjectError extends Error {
    diagnostic: Diagnostic;
    constructor(diagnostic: Diagnostic) {
        super(diagnostic.message);
        this.diagnostic = diagnostic;
    }
}
