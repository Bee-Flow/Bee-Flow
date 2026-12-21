/** Runs only the fixed package review component in the restricted compiler process. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const runtime = createRequire(import.meta.url);
const fixture = runtime(path.join(process.cwd(), 'fixture.cjs')) as (
    record: { exports: unknown }, frame: (id: string) => unknown,
) => void;

function frame(id: string) {
    switch (id) {
        case 'react': return runtime('react');
        case 'react/jsx-runtime': return runtime('react/jsx-runtime');
        case '@tanstack/react-virtual': return runtime('@tanstack/react-virtual');
        default: throw Error('Unexpected dependency in managed package fixture');
    }
}

const record = { exports: {} as { Check: ComponentType } };
fixture(record, frame);
if (renderToStaticMarkup(createElement(record.exports.Check)) !== '<span>checked</span>') throw Error('Unexpected result');
process.stdout.write('checked');
