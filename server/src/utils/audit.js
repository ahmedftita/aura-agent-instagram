import { Activity } from '../models/index.js';
import logger from '../config/logger.js';

export async function logActivity({
  actor = null,
  actorType = 'user',
  action,
  entityType = '',
  entityId = null,
  description,
  metadata = {},
  ipAddress = '',
}) {
  try {
    return await Activity.create({
      actor,
      actorType,
      action,
      entityType,
      entityId,
      description: String(description).slice(0, 1000),
      metadata,
      ipAddress,
    });
  } catch (err) {
    logger.warn('Failed to write activity log', { action, err });
    return null;
  }
}
