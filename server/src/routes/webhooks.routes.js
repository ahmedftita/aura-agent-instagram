import { Router } from 'express';
import {
  handleInstagramWebhook,
  verifyInstagramWebhook,
} from '../webhooks/instagramWebhook.js';

const router = Router();

router.get('/instagram', verifyInstagramWebhook);
router.post('/instagram', handleInstagramWebhook);

export default router;
