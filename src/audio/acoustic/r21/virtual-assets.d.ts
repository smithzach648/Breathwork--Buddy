declare module 'virtual:r21-preview-assets' {
    export const loadSealedAsset: typeof import('./assets').loadSealedAsset;
    export const loadAuthoredAssets: typeof import('./assets').loadAuthoredAssets;
    export const workletUrl: typeof import('./assets').workletUrl;
}
