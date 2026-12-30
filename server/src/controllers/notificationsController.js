import { Notification } from '../models/index.js';
import { asyncHandler } from '../utils/errors.js';

export const listNotifications = asyncHandler(async (req, res) => {
  const filter = { $or: [{ user: req.user._id }, { user: null }] };
  const items = await Notification.find(filter).sort({ createdAt: -1 }).limit(40).lean();
  const unreadCount = await Notification.countDocuments({ ...filter, read: false });
  res.json({ success: true, data: items, unreadCount });
});

export const markNotificationRead = asyncHandler(async (req, res) => {
  await Notification.findByIdAndUpdate(req.params.id, { read: true });
  res.json({ success: true, data: { read: true } });
});

export const markAllNotificationsRead = asyncHandler(async (req, res) => {
  await Notification.updateMany(
    { $or: [{ user: req.user._id }, { user: null }], read: false },
    { read: true }
  );
  res.json({ success: true, data: { allRead: true } });
});
