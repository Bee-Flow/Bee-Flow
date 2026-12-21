import { singleCodeNode } from '@shared/appDefinition/codeOps.mjs';
import { isObject } from '../../state/actionSteps';

export function isVisualScreen(screen: unknown, components: unknown): boolean {
    if (!isObject(screen) || screen.kind !== 'code' || !isObject(components)) return false;
    const props = singleCodeNode(screen)?.props;
    const name = isObject(props) ? props.component : null;
    const decl = typeof name === 'string' && Object.hasOwn(components, name) ? components[name] : null;
    return isObject(decl) && decl.visual === true;
}
