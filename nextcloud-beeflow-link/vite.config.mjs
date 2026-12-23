import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
    define: {
        'process.env.NODE_ENV': JSON.stringify('production'),
        __VUE_OPTIONS_API__: false,
        __VUE_PROD_DEVTOOLS__: false,
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
    },
    build: {
        target: 'es2022',
        outDir: 'js',
        emptyOutDir: false,
        lib: { entry: mode === 'files' ? 'src/files.ts' : 'src/session.ts', name: 'BeeFlowLink', formats: ['iife'], fileName: () => mode === 'files' ? 'files.js' : 'session.js' },
    },
}))
