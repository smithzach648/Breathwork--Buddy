import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
    appId: 'com.breathward.app',
    appName: 'Breathward',
    webDir: 'dist-android',
    server: { androidScheme: 'https', hostname: 'localhost', cleartext: false },
    android: { allowMixedContent: false, captureInput: true },
};

export default config;
