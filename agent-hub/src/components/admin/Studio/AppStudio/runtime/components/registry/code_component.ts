import { Code2 } from 'lucide-react';
import CodeComponentHost from '../codeComponent/CodeComponentHost';
import type { ComponentExtension } from '../../componentRegistry.types';

/**
 * `code_component`: one placed instance of a code component the app declares, drawn from its
 * pinned build in the react_block's sealed frame (../codeComponent/). The frame runtime is its
 * own chunk, loaded when an app draws one.
 */
const codeComponent: ComponentExtension = {
    Component: CodeComponentHost as ComponentExtension['Component'],
    icon: Code2,
    sample: { props: {} },
};

export default codeComponent;
