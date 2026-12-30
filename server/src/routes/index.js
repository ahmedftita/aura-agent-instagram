import { Router } from 'express';
import authRoutes from './auth.routes.js';
import dashboardRoutes from './dashboard.routes.js';
import prospectsRoutes from './prospects.routes.js';
import conversationsRoutes from './conversations.routes.js';
import messagesRoutes from './messages.routes.js';
import contentRoutes from './content.routes.js';
import calendarRoutes from './calendar.routes.js';
import approvalsRoutes from './approvals.routes.js';
import campaignsRoutes from './campaigns.routes.js';
import analyticsRoutes from './analytics.routes.js';
import aiRoutes from './ai.routes.js';
import instagramRoutes from './instagram.routes.js';
import settingsRoutes from './settings.routes.js';
import webhooksRoutes from './webhooks.routes.js';
import notificationsRoutes from './notifications.routes.js';
import env from '../config/env.js';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({
    success: true,
    service: 'AuraDigital Social Agent API',
    status: 'ok',
    demoMode: env.DEMO_MODE,
    timestamp: new Date().toISOString(),
  });
});

router.use('/auth', authRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/prospects', prospectsRoutes);
router.use('/conversations', conversationsRoutes);
router.use('/messages', messagesRoutes);
router.use('/content', contentRoutes);
router.use('/calendar', calendarRoutes);
router.use('/approvals', approvalsRoutes);
router.use('/campaigns', campaignsRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/ai', aiRoutes);
router.use('/instagram', instagramRoutes);
router.use('/settings', settingsRoutes);
router.use('/webhooks', webhooksRoutes);
router.use('/notifications', notificationsRoutes);

export default router;
