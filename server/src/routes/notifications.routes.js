import { Router } from 'express';
import * as ctrl from '../controllers/notificationsController.js';
import { authenticate } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';

const router = Router();
router.use(authenticate, csrfProtect);

router.get('/', ctrl.listNotifications);
router.patch('/:id/read', ctrl.markNotificationRead);
router.post('/read-all', ctrl.markAllNotificationsRead);

export default router;
