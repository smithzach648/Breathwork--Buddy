import { isAndroidApp } from '../../../platform/android';

declare const __INTEGRATED_HTTPS_ORIGIN__: string;

export const integratedApplicationBuild = import.meta.env.MODE === 'r21-integrated' || import.meta.env.MODE === 'android';
export const integratedPreviewBuild = integratedApplicationBuild || import.meta.env.MODE === 'r21-preview' || import.meta.env.MODE === 'r21-qa';
const releaseOrigin = typeof __INTEGRATED_HTTPS_ORIGIN__ === 'string' ? __INTEGRATED_HTTPS_ORIGIN__ : '';
const location = globalThis.location;
export const integratedPreviewAvailable = integratedPreviewBuild && (import.meta.env.MODE === 'android' ? isAndroidApp : releaseOrigin
    ? integratedApplicationBuild && globalThis.isSecureContext === true && location?.origin === releaseOrigin &&
        location.pathname.startsWith(import.meta.env.BASE_URL)
    : ['localhost', '127.0.0.1', '[::1]'].includes(location?.hostname));
export const integratedApplicationAvailable = integratedApplicationBuild && integratedPreviewAvailable;
