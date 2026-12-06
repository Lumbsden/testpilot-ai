import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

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
    plugins: [react()],
    server: {
      proxy: {
        '/api': `http://127.0.0.1:${apiPort}`
      }
    }
  };
});
