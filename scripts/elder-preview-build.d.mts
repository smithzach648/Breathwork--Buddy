import type { Plugin } from 'vite';
export function elderPreviewBuild(mode: string): { pin: string; combined: boolean; preflight?: boolean; revised?: boolean;
    inventory?: import('../src/audio/acoustic/r21/authored/resource-contract').ElderInventory; plugins: Plugin[]; globs: string[] };
