export const integratedPreviewBuild = import.meta.env.MODE === 'r21-preview' || import.meta.env.MODE === 'r21-qa';
export const integratedPreviewAvailable = integratedPreviewBuild &&
    ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname);
