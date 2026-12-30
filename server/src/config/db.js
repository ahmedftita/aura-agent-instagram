import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import env from './env.js';
import logger from './logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let memoryServerInstance = null;
let connectPromise = null;

export async function connectDatabase(overrideUri = null) {
  mongoose.set('strictQuery', true);

  let uri = overrideUri || env.MONGODB_URI;

  if (!overrideUri && env.USE_MEMORY_DB && env.NODE_ENV !== 'production') {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const downloadDir =
      process.env.MONGOMS_DOWNLOAD_DIR ||
      path.resolve(__dirname, '../../../node_modules/.cache/mongodb-memory-server');
    memoryServerInstance = await MongoMemoryServer.create({
      binary: { downloadDir },
      instance: { dbName: 'auradigital_social_agent' },
    });
    uri = memoryServerInstance.getUri();
    logger.warn('Using in-memory MongoDB server (dev/demo only — data resets on restart)');
  }

  await mongoose.connect(uri, {
    autoIndex: env.NODE_ENV !== 'production',
    serverSelectionTimeoutMS: 8000,
  });

  logger.info('MongoDB connected', {
    host: mongoose.connection.host,
    name: mongoose.connection.name,
  });

  return mongoose.connection;
}

// Reuse an existing Mongoose connection across warm serverless invocations (e.g. Vercel Services).
export async function ensureDatabaseConnected() {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  if (!connectPromise) {
    connectPromise = connectDatabase().finally(() => {
      connectPromise = null;
    });
  }
  return connectPromise;
}

export async function disconnectDatabase() {
  connectPromise = null;
  await mongoose.disconnect();
  if (memoryServerInstance) {
    await memoryServerInstance.stop();
    memoryServerInstance = null;
  }
}
