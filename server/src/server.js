import env from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import logger from './config/logger.js';
import app from './app.js';
import { startScheduler, stopScheduler } from './jobs/scheduler.js';
import { runSeed } from './seeds/seed.js';
import { User } from './models/index.js';
import { getActiveAccount } from './services/instagramService.js';

async function bootstrap() {
  try {
    await connectDatabase();

    // Auto-seed when using ephemeral memory DB in dev/demo mode so workspace starts ready
    const userCount = await User.countDocuments();
    if (env.DEMO_MODE && userCount === 0) {
      logger.info('Empty database detected in DEMO_MODE — running initial idempotent demo seed');
      await runSeed({ silent: true });
    }

    const activeIg = await getActiveAccount({ includeToken: true });
    if (activeIg) {
      logger.info('Saved Instagram account restored from database', {
        username: activeIg.username,
        connectionMode: activeIg.connectionMode,
        hasToken: Boolean(activeIg.encryptedAccessToken),
      });
    }

    startScheduler();

    const server = app.listen(env.PORT, () => {
      logger.info('AuraDigital Social Agent API listening', {
        port: env.PORT,
        env: env.NODE_ENV,
        demoMode: env.DEMO_MODE,
        clientUrl: env.CLIENT_URL,
      });
    });

    const shutdown = async (signal) => {
      logger.info(`Received ${signal}, shutting down gracefully`);
      stopScheduler();
      server.close(async () => {
        await disconnectDatabase();
        process.exit(0);
      });
      setTimeout(() => process.exit(1), 8000);
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (err) {
    logger.error('Failed to start server', { err });
    process.exit(1);
  }
}

bootstrap();
