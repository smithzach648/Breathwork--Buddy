import type { Collection } from './independent';

export type ResourceGroup = 'shared' | Collection;
export interface ElderFile { file: string; sha256: string; bytes: number }
export interface ElderInventory {
    pin: string;
    folder: string;
    bundled?: true;
    groups: Record<ResourceGroup, ElderFile[]>;
}
