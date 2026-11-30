import type { Collection } from './independent';

export type ResourceGroup = 'shared' | Collection;
export interface ElderFile { file: string; sha256: string; bytes: number }
export interface ElderInventory {
    pin: string;
    folder: string;
    groups: Record<ResourceGroup, ElderFile[]>;
}
