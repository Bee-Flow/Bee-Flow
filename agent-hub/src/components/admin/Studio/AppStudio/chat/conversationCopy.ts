/**
 * Studio shows prose and names, never a tool payload or a model's reasoning.
 * The stream and saved transcript stay intact. These guards also cover older
 * conversations and providers that send markup in the answer channel.
 */
const INTERNAL_NAME = /\b(?:(?:app|tbl|cmp|scr|act|sec|ds|conn|msr|test|var|plan|sat|model)_[a-z0-9_]+|Part[\da-f]{12}|code_component|react_block|(?:prop|binding|schema)\.\w+)\b/i;
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|s?css|html?|jsonc?|ya?ml|sql|vue|svelte|py|sh|mdx?)\b/i;
const SOURCE_SHAPE = /(?:=>|\b(?:const|let|var|type)\s+[$\w]+\s*=|\b(?:function|interface|class)\s+[$\w]+\s*[(<{]|\b(?:import|export)\s+(?:[*{]|default\b|(?:[\w,$]+\s+)?from\s+['"])|[{}][\s"']*\w+["']?\s*:|<\/?[a-z][^>]*>|\b(?:Type|Reference|Syntax)Error:|\b(?:npm|npx|pnpm|yarn)\s+\w+|\bTS\d{4}\b)/i;
const SCRIPT = /(?:```|~~~|(?:console|window|document|React)\.\w+\s*\(|\b(?:function|eval|alert|useState|require|fetch)\s*\(|^\s*(?:return\s+[({<]|(?:if|for|while)\s*\(|[$\w.]+\([^)]*\);|(?:GET|POST|PUT|PATCH|DELETE)\s+\/|\$\s+(?:npm|node|git|cd|cat|python|curl)\b))/im;
const STACK_FRAME = /^\s*(?:at\s+\S+\s*\(|[\[{}\]]+$)/;
const COLUMN_QUERY = /\bSELECT\s+[\w.]+\s+FROM\s+[\w.]+/;
const RAW_QUERY = /\b(?:select\s+(?:\*|[\w.]+(?:\s*,\s*[\w.]+)+|(?:count|sum|avg|min|max)\([^)]*\))\s+from\s+\w+|insert\s+into\s+\w+\s*\(|delete\s+from\s+\w+\s+where|create\s+table\s+\w+\s*\()/i;

export function containsSource(value: unknown): boolean {
    return typeof value === 'string'
        && (SOURCE_FILE.test(value) || SOURCE_SHAPE.test(value) || SCRIPT.test(value) || RAW_QUERY.test(value) || COLUMN_QUERY.test(value));
}

export function plainLine(value: unknown): string {
    if (typeof value !== 'string') return '';
    const line = value.trim();
    if (INTERNAL_NAME.test(line) || containsSource(line) || STACK_FRAME.test(line)) return '';
    return line;
}

/** Keep everyday labels set in backticks as words, including names with spaces. */
function words(line: string): string {
    if (!line.includes('`')) return line;
    const cleaned = line.replace(/`+([^`\n]*)`+/g, (_mark, label: string) => {
        const text = label.trim();
        return /^[\p{L}\p{N} \-’'&]+$/u.test(text) && plainLine(text) ? text : '\u0000';
    });
    if (cleaned.includes('\u0000') || cleaned.includes('`')) return '';
    return cleaned;
}

/** If a provider appended a file reference, preserve other complete sentences on the line. */
function proseLine(line: string): string {
    const all = words(line);
    if (all && plainLine(all)) return all;
    if (line.includes('<') || line.includes('{') || SCRIPT.test(line)) return '';
    return line.split(/(?<=[.!?])\s+/).map(words).filter(s => !!plainLine(s)).join(' ');
}

export function assistantText(raw: unknown): string {
    if (typeof raw !== 'string' || !raw) return '';
    const text = raw.replace(/<(think|thinking|reasoning|analysis)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
    const lines: string[] = [];
    let fence = '';
    for (const line of text.split(/\r?\n/)) {
        const start = line.trimStart();
        if (fence) {
            if (start.startsWith(fence) && !start.slice(fence.length).trim()) fence = '';
            continue;
        }
        const delimiter = /^`{3,}|^~{3,}/.exec(start);
        if (delimiter) { fence = delimiter[0]; continue; }
        const prose = proseLine(line);
        if (!start || prose) lines.push(prose);
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
