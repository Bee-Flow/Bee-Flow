/**
 * The write allow-list is independent of the name inventory. Only explicitly
 * reviewed numbers, switches and closed lists belong here. In particular, never infer a writable
 * setting from a suffix, a sample file or a key in the database.
 */
export interface Setting {
    name: string;
    group: string;
    defaultValue: number;
    min: number;
    max: number;
    kind: 'integer' | 'decimal' | 'switch' | 'choice';
    /** Public, ordered choices. Their indices are persisted, so only append. */
    options?: readonly string[];
    /** Translation suffix for the special meaning of 0, e.g. unlimited or disabled. */
    zero?: string;
    restart: boolean;
}

export type Spec = Omit<Setting, 'group'>;
type Input = Exclude<Setting['kind'], 'choice'> | { kind?: 'decimal'; zero: string };

export function live(name: string, defaultValue: number, min: number, max: number, input: Input = 'integer'): Spec {
    const spec = { name, defaultValue, min, max, restart: false };
    if (typeof input === 'string') return { ...spec, kind: input };
    return { ...spec, kind: input.kind ?? 'integer', zero: input.zero };
}

/** A router, pool or other long-lived object captures this setting once at startup. */
export function atBoot(name: string, defaultValue: number, min: number, max: number, input: Input = 'integer'): Spec {
    return { ...live(name, defaultValue, min, max, input), restart: true };
}

/** A switch whose consumer reads a particular spelling of on and off. */
export function flag(name: string, defaultOn: boolean, options: readonly [string, string], restart = false): Spec {
    return { ...live(name, Number(defaultOn), 0, 1, 'switch'), restart, options };
}

/** No free-form strings ever go into the process overlay. */
export function choice(name: string, fallback: string, options: readonly string[], restart = false): Spec {
    return { name, defaultValue: options.indexOf(fallback), min: 0, max: options.length - 1, kind: 'choice', restart, options };
}

export function accepts(spec: Spec, value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value)
        && (spec.kind === 'decimal' || Number.isSafeInteger(value))
        && value >= spec.min && value <= spec.max;
}

export function compile(groups: Record<string, readonly Spec[]>): ReadonlyMap<string, Setting> {
    const settings = new Map<string, Setting>();
    for (const [group, entries] of Object.entries(groups)) {
        for (const spec of entries) {
            if (spec.options && new Set(spec.options).size !== spec.options.length) {
                throw new Error('Duplicate choices for ' + spec.name);
            }
            if (settings.has(spec.name) || !accepts(spec, spec.defaultValue) || (spec.zero && spec.min !== 0)) {
                throw new Error('Duplicate setting or invalid default for ' + spec.name);
            }
            settings.set(spec.name, { ...spec, group });
        }
    }
    return settings;
}
