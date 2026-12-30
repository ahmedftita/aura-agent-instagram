import { Router } from 'express';
import * as ctrl from '../controllers/conversationsController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { aiRateLimiter } from '../middleware/rateLimiter.js';
import { validate } from '../middleware/validate.js';
import { draftMessageSchema } from '../validators/schemas.js';

const router = Router();
router.use(authenticate, csrfProtect);

router.get('/', ctrl.listConversations);
router.get('/sync/status', ctrl.getSyncStatus);
router.post('/sync', authorize('owner', 'admin', 'editor'), ctrl.syncConversations);
router.post('/', authorize('owner', 'admin', 'editor'), ctrl.createConversation);
router.get('/:id', ctrl.getConversation);
router.post('/:id/analyze', authorize('owner', 'admin', 'editor'), aiRateLimiter, ctrl.runConversationAnalysis);
router.post('/:id/ai-reply', authorize('owner', 'admin', 'editor'), aiRateLimiter, ctrl.generateAIReplyDraft);
router.post('/:id/messages', authorize('owner', 'admin', 'editor'), validate(draftMessageSchema), ctrl.createMessageDraft);

export default router;
