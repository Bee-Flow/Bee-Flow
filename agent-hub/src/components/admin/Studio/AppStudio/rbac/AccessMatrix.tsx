import { Check, LayoutGrid } from 'lucide-react';
import { useMemo } from 'react';
import useAppRoles from './useAppRoles';
import type { AppDefinition, AppNode } from '../inspector/appDefinition';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import EmptyState from '@/components/shared/EmptyState';
import { useMayDo } from '../collab/buildRights';
import { componentTypeLabel } from '../editor/componentTypeText';
import { visualNodeName } from '../editor/visualIdentity';
import { getVisibleToRoles, setVisibleToRoles } from '../state/definitionOps';

/**
 * AccessMatrix — the "who sees what" grid: screens + their top-level components
 * down the side, roles across the top. A checked cell means that role can see
 * that screen/component; toggling writes screen/node.visibleToRoles into the
 * DEFINITION via onCommit + setVisibleToRoles.
 *
 * Gate semantics mirror the schema: an EMPTY visibleToRoles means "everyone"
 * (all cells checked). Unchecking a role converts that into an explicit
 * allow-list of the other roles; re-checking until every role is covered
 * normalises back to "everyone" (empty). Clearing the LAST role means "nobody",
 * which an empty list cannot express — that writes the NOBODY sentinel, a key
 * no viewer's role can ever equal (role keys start with a lowercase letter), so
 * roleAllows() matches no one. This is PRESENTATIONAL — the real boundary is
 * row-level security on the data, enforced server-side.
 */

const NOBODY = '__nobody__';

/** One row of the grid: a screen, or a top-level component on it. */
interface MatrixItem {
    id: string | undefined;
    kind: 'screen' | 'node';
    label: string | undefined;
    depth: number;
}

function nodeLabel(node: AppNode, t: TranslateFn, def: AppDefinition | null) {
    const props = node.props || {};
    const text = props.label || props.title || props.text || props.heading;
    const base = visualNodeName(def, node, t) ?? componentTypeLabel(node.type, t);
    if (typeof text === 'string' && text.trim()) return `${base} · ${text.trim().slice(0, 24)}`;
    return base;
}

function buildItems(def: AppDefinition | null, t: TranslateFn) {
    const items: MatrixItem[] = [];
    for (const screen of def?.screens || []) {
        items.push({ id: screen.id, kind: 'screen', label: screen.name || t('studio_apps_edit.access_matrix.screen', 'Screen'), depth: 0 });
        for (const section of screen.sections || []) {
            for (const node of section.children || []) {
                items.push({ id: node.id, kind: 'node', label: nodeLabel(node, t, def), depth: 1 });
            }
        }
    }
    return items;
}

export default function AccessMatrix({ appId, definition = null, onCommit = null }: {
    appId: string | null | undefined;
    definition?: AppDefinition | null;
    onCommit?: ((definition: AppDefinition) => void) | null;
}) {
    const { t } = useTranslation();
    // Roles are the owner's to make: a builder is not told to make them.
    const makesRoles = useMayDo('roles');
    const { roles } = useAppRoles(appId);
    const roleKeys = useMemo(() => roles.map((r) => r.key), [roles]);
    const items = useMemo(() => buildItems(definition, t), [definition, t]);

    const isChecked = (itemId: string | undefined, roleKey: string) => {
        const gate = getVisibleToRoles(definition, itemId);
        return gate.length === 0 || gate.includes(roleKey);
    };

    const hiddenFromAll = (itemId: string | undefined) => {
        const gate = getVisibleToRoles(definition, itemId);
        return gate.length > 0 && gate.every((k: string) => k === NOBODY);
    };

    const toggle = (itemId: string | undefined, roleKey: string) => {
        if (!onCommit || !definition) return;
        const gate = getVisibleToRoles(definition, itemId);
        const allowed = gate.filter((k: string) => k !== NOBODY);
        const next = new Set(gate.length === 0 ? roleKeys : allowed);
        if (gate.length === 0) next.delete(roleKey); // was "everyone" → drop this role
        else if (next.has(roleKey)) next.delete(roleKey);
        else next.add(roleKey);
        let keys = [...next];
        // Covering every role == no restriction — normalise to "everyone".
        if (roleKeys.length && roleKeys.every((k) => next.has(k))) keys = [];
        else if (keys.length === 0) keys = [NOBODY]; // cleared every role == nobody
        const nextDef = setVisibleToRoles(definition, itemId, keys);
        if (nextDef !== definition) onCommit(nextDef);
    };

    if (!definition) return null;
    if (roleKeys.length === 0) {
        return (
            <EmptyState
                icon={<LayoutGrid className="h-8 w-8" aria-hidden="true" />}
                title={t('studio_apps_edit.access_matrix.no_roles', 'No roles yet')}
                description={makesRoles ? t('studio_apps_edit.access_matrix.no_roles_desc', 'Create roles on the Roles tab first — then you can choose which screens and components each role sees here.') : t('studio_builders.no_roles_builder', 'This app has no roles yet. The owner of the app makes them.')}
            />
        );
    }

    return (
        <div data-testid="access-matrix" className="flex flex-col gap-3">
            <p className="text-xs text-[var(--text-tertiary)]">
                {t('studio_apps_edit.access_matrix.help', 'A checked cell means that role can see the screen or component. Cleared cells hide it from that role, and clearing every role hides it from everyone. This is a preview aid — data access is always enforced by row-level security.')}
            </p>
            <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                    <thead>
                        <tr>
                            <th className="sticky left-0 z-10 px-2 py-2 text-left text-xs font-semibold [background:var(--bg-secondary)] [color:var(--text-secondary)]!">
                                {t('studio_apps_edit.access_matrix.screen_component', 'Screen / component')}
                            </th>
                            {roles.map((r) => (
                                <th key={r.key} className="px-3 py-2 text-center text-xs font-semibold text-[var(--text-secondary)]">
                                    {r.label || r.key}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((item) => (
                            <tr key={item.id} className="border-t border-[var(--border-subtle)]">
                                <td
                                    className="sticky left-0 z-10 px-2 py-1.5"
                                    style={{ background: 'var(--bg-secondary)', paddingLeft: item.depth ? '1.25rem' : '0.5rem' }}
                                >
                                    <span
                                        className={`truncate ${item.kind === 'screen' ? '[color:var(--text-primary)] [font-weight:600]' : '[color:var(--text-secondary)] [font-weight:400]'}`}
                                    >
                                        {item.label}
                                    </span>
                                    {hiddenFromAll(item.id) ? (
                                        <span className="ml-2 text-[11px] italic text-[var(--text-tertiary)]">
                                            {t('studio_apps_edit.access_matrix.hidden_all', 'Hidden from everyone')}
                                        </span>
                                    ) : null}
                                </td>
                                {roles.map((r) => {
                                    const checked = isChecked(item.id, r.key);
                                    return (
                                        <td key={r.key} className="px-3 py-1.5 text-center">
                                            <button
                                                type="button"
                                                role="checkbox"
                                                aria-checked={checked}
                                                aria-label={t('studio_apps_edit.access_matrix.visible_to', '{item} visible to {role}', { item: item.label, role: r.label || r.key })}
                                                onClick={() => toggle(item.id, r.key)}
                                                className="inline-flex h-5 w-5 items-center justify-center rounded border transition-colors"
                                                style={checked
                                                    ? { background: 'var(--accent-primary)', borderColor: 'var(--accent-primary)', color: '#fff' }
                                                    : { background: 'transparent', borderColor: 'var(--border-default)', color: 'transparent' }}
                                            >
                                                <Check className={`h-3.5 w-3.5 ${checked ? '[opacity:1]' : '[opacity:0]'}`} aria-hidden="true" />
                                            </button>
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
