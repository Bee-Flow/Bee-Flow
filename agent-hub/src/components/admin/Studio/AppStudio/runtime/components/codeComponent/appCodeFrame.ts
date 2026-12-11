/**
 * What the frame of one code component instance gets, besides the runtime (virtual:app-code-runtime):
 *
 *   instanceModule(bundle, name)   the build's bundle (CommonJS, every component a named export)
 *                                  with the one component of this instance as its default export,
 *                                  the shape the frame's mount loads (mountCore.ts)
 *   loadAppCodeRuntime()           the runtime text, its own chunk, loaded once per page
 *   valuesWithDefaults(...)        the instance's values over the defaults its component declares
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The values one instance hands its component: every declared `default` the instance leaves out,
 * as a fixed value, under the instance's own values. The generated types promise a prop with a
 * default is always there (server/appStudio/code/envTypes.mts), so the host keeps that promise.
 */
export function valuesWithDefaults(codeComponents: unknown, name: string, values: unknown): Obj {
    const own = isObj(values) ? values : {};
    const decl = isObj(codeComponents) && isObj(codeComponents[name]) ? codeComponents[name] : null;
    const props = decl && isObj(decl.props) ? decl.props : {};
    const out: Obj = {};
    for (const [prop, d] of Object.entries(props)) {
        if (isObj(d) && d.default !== undefined && own[prop] === undefined) out[prop] = { kind: 'static', value: d.default };
    }
    return { ...out, ...own };
}

/** The bundle with `name` as the module's default export. */
export function instanceModule(bundle: string, name: string): string {
    return `${bundle}\n;module.exports = { default: module.exports[${JSON.stringify(name)}] };\n`;
}

let runtimeText: string | null = null;
let pending: Promise<string> | null = null;

export function loadAppCodeRuntime(): Promise<string> {
    if (runtimeText !== null) return Promise.resolve(runtimeText);
    if (!pending) {
        pending = import('virtual:app-code-runtime')
            .then((mod) => {
                runtimeText = mod.default;
                return runtimeText;
            })
            .catch((err: unknown) => {
                pending = null;
                throw err;
            });
    }
    return pending;
}
