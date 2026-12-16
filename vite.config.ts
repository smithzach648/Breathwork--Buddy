import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { elderPreviewBuild } from './scripts/elder-preview-build.mjs';
import { canonicalPreviewBuild } from './scripts/canonical-preview-build.mjs';
export default defineConfig(({ mode }) => {
  const android = mode === 'android';
  const base = android ? '/' : '/Breathwork--Buddy/';
  const elder = elderPreviewBuild(mode);
  const canonical = canonicalPreviewBuild(mode);
  const httpsOrigin = mode === 'r21-integrated'
    ? loadEnv(mode, '.', 'BBW_INTEGRATED_').BBW_INTEGRATED_HTTPS_ORIGIN ?? ''
    : '';
  if (httpsOrigin) {
    const configured = new URL(httpsOrigin);
    if (configured.protocol !== 'https:' || configured.origin !== httpsOrigin)
      throw new Error('Use an exact HTTPS origin without a path for the integrated delivery build.');
    if (!elder.pin || Object.keys(canonical.catalog).length !== 2)
      throw new Error('The integrated delivery build requires the qualified narration pack and both standalone editions.');
  }
  if (android && (!elder.pin || Object.keys(canonical.catalog).length !== 2))
    throw new Error('Android requires the verified Elder inventory and both standalone editions.');
  const authoredBuild = android || mode === 'r21-preview' || mode === 'r21-qa' || mode === 'r21-integrated';
  return {
  define: {
    __INTEGRATED_HTTPS_ORIGIN__: JSON.stringify(httpsOrigin),
    __PRIVATE_CANONICAL_AUDIO__: JSON.stringify(canonical.catalog),
    __ELDER_PREVIEW_PIN__: JSON.stringify(elder.pin),
    __ELDER_COMBINED_PREVIEW__: JSON.stringify(elder.combined),
    __ELDER_REVISED_PREVIEW__: JSON.stringify(!!elder.revised),
    __ARRIVAL_PREFLIGHT__: JSON.stringify(!!elder.preflight),
    ...(elder.revised ? { 'import.meta.env.VITE_FOCUS_TRACKS': JSON.stringify('core,reflection,imagery,symbolic') } : {}),
  },
  base,
  plugins: [
    react(),
    ...elder.plugins,
    ...canonical.plugins,
    {
      name: 'r21-local-preview-assets',
      resolveId(id) {
        if (id === 'virtual:r21-preview-assets' || id === 'virtual:focus-catalog-data' || id === 'virtual:living-substrate-content' ||
            id === 'virtual:elder-offline-inventory') return '\0' + id;
      },
      load(id) {
        if (id === '\0virtual:elder-offline-inventory') return 'export default ' + JSON.stringify(elder.inventory ?? null);
        if (id === '\0virtual:focus-catalog-data') {
          if (authoredBuild || mode === 'test')
            return 'export { default } from "/src/features/focus-practice/catalog-data.json";';
          return 'export default { entries: [] };';
        }
        if (id === '\0virtual:living-substrate-content') {
          if (elder.combined || mode === 'test') return 'export { default } from "/src/features/living-substrate/content.json";';
          return 'export default { journeys: [], terms: {} };';
        }
        if (id !== '\0virtual:r21-preview-assets') return;
        if (authoredBuild)
          return 'export { loadSealedAsset, loadAuthoredAssets, workletUrl } from "/src/audio/acoustic/r21/assets.ts";';
        return 'throw new Error("Integrated audio is unavailable in this build.");';
      },
    },
    android ? {
      name: 'breathward-android-shell',
      resolveId(id) { if (id === 'virtual:pwa-register/react') return '\0breathward-android-updates'; },
      load(id) {
        if (id === '\0breathward-android-updates')
          return 'export function useRegisterSW(){return {needRefresh:[false],offlineReady:[false],updateServiceWorker:async()=>{}}}';
      },
    } : VitePWA({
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
        globPatterns: ['**/*.{js,css,html,png}', 'audio/voice/*.{mp3,wav}', 'audio/breath/*.{mp3,wav}', 'audio/signals/*.{mp3,wav}',
          'assets/felt.melodic.*.wav', ...elder.globs],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: `${base}index.html`,
        ...(elder.pin ? { navigateFallbackDenylist: [/^\/Breathwork--Buddy\/listen\//] } : {}),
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
  };
});
