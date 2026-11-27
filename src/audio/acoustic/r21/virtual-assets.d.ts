declare module 'virtual:r21-preview-assets' {
    export const loadSealedAsset: typeof import('./assets').loadSealedAsset;
    export const loadAuthoredAssets: typeof import('./assets').loadAuthoredAssets;
    export const workletUrl: typeof import('./assets').workletUrl;
}
declare module 'virtual:focus-catalog-data' {
    const data: typeof import('../../../features/focus-practice/catalog-data.json');
    export default data;
}
