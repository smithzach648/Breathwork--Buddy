import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
const base = '/Breathwork--Buddy/';

export default defineConfig(({ mode }) => ({
  base,
  plugins: [
    react(),
    {
      name: 'r21-local-preview-assets',
      resolveId(id) {
        if (id === 'virtual:r21-preview-assets' || id === 'virtual:focus-catalog-data') return '\0' + id;
      },
      load(id) {
        if (id === '\0virtual:focus-catalog-data') {
          if (mode === 'r21-preview' || mode === 'r21-qa' || mode === 'test')
            return 'export { default } from "/src/features/focus-practice/catalog-data.json";';
          return 'export default { entries: [] };';
        }
        if (id !== '\0virtual:r21-preview-assets') return;
        if (mode === 'r21-preview' || mode === 'r21-qa')
          return 'export { loadSealedAsset, loadAuthoredAssets, workletUrl } from "/src/audio/acoustic/r21/assets.ts";';
        return 'throw new Error("Integrated audio is unavailable in this build.");';
      },
    },
    VitePWA({
      scope: base,
      registerType: 'prompt',
      includeManifestIcons: false,
      manifest: {
        id: base,
        name: 'Breathward',
        short_name: 'Breathward',
        start_url: base,
        scope: base,
        display: 'standalone',
        theme_color: '#285c4b',
        background_color: '#f4f3ec',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png}', 'audio/voice/*.{mp3,wav}', 'audio/breath/*.{mp3,wav}', 'audio/signals/*.{mp3,wav}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: `${base}index.html`,
      },
    }),
  ],
  test: {
    // Bound CPU/memory contention from concurrent jsdom workers; retain all original deadlines/assertions.
    maxWorkers: 2,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
  },
}));
