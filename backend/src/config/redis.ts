import { Redis } from 'ioredis';
import type { AppConfig } from './env.js';

/** Connection options for BullMQ queues and workers (workers require maxRetriesPerRequest: null). */
export function bullConnection(config: Pick<AppConfig, 'redis'>): { url: string; maxRetriesPerRequest: null; connectionName: string } {
  return { url: config.redis.url, maxRetriesPerRequest: null, connectionName: 'correm-books-jobs' };
}

/** A small client for readiness checks: fails fast instead of queueing commands while Redis is down. */
export function createRedisClient(config: Pick<AppConfig, 'redis'>, connectionName: string): Redis {
  return new Redis(config.redis.url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    connectionName,
  });
}

export async function pingRedis(client: Redis): Promise<boolean> {
  try {
    if (client.status === 'wait' || client.status === 'end') await client.connect();
    const reply: string = await client.ping();
    return reply === 'PONG';
  } catch {
    return false;
  }
}
