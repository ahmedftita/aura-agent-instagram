import { Notification, User } from '../models/index.js';
import logger from '../config/logger.js';

export async function createNotification({ userId = null, type, title, message, link = '', metadata = {} }) {
  try {
    if (userId) {
      return await Notification.create({ user: userId, type, title, message, link, metadata });
    }
    // Notify active owners/admins when userId is null
    const admins = await User.find({ isActive: true, role: { $in: ['owner', 'admin'] } }).select('_id');
    if (!admins.length) {
      return await Notification.create({ user: null, type, title, message, link, metadata });
    }
    const docs = admins.map((u) => ({
      user: u._id,
      type,
      title,
      message,
      link,
      metadata,
    }));
    return await Notification.insertMany(docs);
  } catch (err) {
    logger.warn('Failed to create notification', { type, err });
    return null;
  }
}
