import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { mountReportingApi } from './reporting-api.mjs';

export default defineConfig(({ mode }) => ({
  appType: 'mpa',
  base: mode === 'pages' ? '/CRSNa/' : '/',
  build: {
    rollupOptions: {
      input: {
        report: fileURLToPath(new URL('./index.html', import.meta.url)),
        dashboard: fileURLToPath(new URL('./dashboard/index.html', import.meta.url)),
      },
    },
  },
  plugins: mode === 'pages' ? [] : [{
    name: 'crsna-reports',
    configureServer: server => mountReportingApi(server),
    configurePreviewServer: server => mountReportingApi(server),
  }],
}));
