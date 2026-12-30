import { Router } from 'express';
import { getCalendarEvents } from '../controllers/contentController.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);
router.get('/', getCalendarEvents);

export default router;
