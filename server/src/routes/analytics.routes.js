import { Router } from 'express';
import * as ctrl from '../controllers/analyticsController.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

router.get('/', ctrl.getAnalytics);
router.get('/export/csv', ctrl.exportAnalyticsCsv);

export default router;
