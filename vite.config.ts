import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import packageMetadata from './package.json' with { type: 'json' };

if (typeof packageMetadata.version !== 'string') {
  throw new Error('No se pudo determinar la versión de la aplicación.');
}
const appVersion = packageMetadata.version;

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const apiPort = Number(env.PORT || 3001);

  if (
    !Number.isSafeInteger(apiPort) ||
    apiPort < 1 ||
    apiPort > 65535
  ) {
    throw new Error('PORT debe ser un puerto valido entre 1 y 65535.');
  }

  return {
    define: {
      __APP_VERSION__: JSON.stringify(appVersion)
    },
    plugins: [
      react(),
      {
        name: 'testpilot-app-metadata',
        transformIndexHtml(html) {
          return html.replaceAll('%APP_VERSION%', appVersion);
        }
      }
    ],
    server: {
      proxy: {
        '/api': `http://127.0.0.1:${apiPort}`
      }
    }
  };
});
