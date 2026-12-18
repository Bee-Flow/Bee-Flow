// SPDX-License-Identifier: AGPL-3.0-or-later
import {defineConfig} from 'vite'

export default defineConfig({
  define: {'process.env.NODE_ENV': JSON.stringify('production')},
  build: {
    outDir: 'onespace_beeflow/js',
    lib: {entry: 'src/assistant/index.js', formats: ['es'], fileName: () => 'assistant.js'},
    rollupOptions: {output: {banner: '/* SPDX-License-Identifier: AGPL-3.0-or-later */'}},
  },
})
