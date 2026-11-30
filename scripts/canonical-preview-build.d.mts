import type { Plugin } from 'vite';

export function canonicalPreviewBuild(mode: string): {
    catalog: Record<string, { file: string; bytes: number; durationSeconds: number }>;
    plugins: Plugin[];
};
