/** Manual-start graph shared by the New menu and the builder's first save. */
export function emptyAutomationDefinition() {
    return {
        schemaVersion: 1,
        trigger: { id: 'trg', type: 'trigger', kind: 'manual', output: {} },
        steps: [],
        edges: [],
        vars: {},
    };
}
