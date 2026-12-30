import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DEMO_MODE: 'true',
      GROQ_API_KEY: '',
      META_APP_ID: '872265262648315',
      META_CONFIG_ID: '1050361107437564',
      META_APP_SECRET: '',
      INSTAGRAM_REDIRECT_URI: 'http://localhost:5000/api/instagram/auth/callback',
      META_WEBHOOK_VERIFY_TOKEN: 'test-verify-token-123',
      JWT_SECRET: 'test-jwt-secret-key-minimum-32-chars-long',
      ENCRYPTION_KEY: 'test-encryption-key-minimum-32-chars-long',
    },
  },
});
