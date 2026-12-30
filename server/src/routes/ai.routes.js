import { Router } from 'express';
import * as ctrl from '../controllers/aiController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { aiRateLimiter } from '../middleware/rateLimiter.js';
import { validate } from '../middleware/validate.js';
import { aiBrainSchema, aiStudioSchema } from '../validators/schemas.js';

const router = Router();
router.use(authenticate, csrfProtect);

router.get('/status', ctrl.aiStatus);
router.post('/studio/generate', authorize('owner', 'admin', 'editor'), aiRateLimiter, validate(aiStudioSchema), ctrl.studioGenerate);
router.post('/weekly-strategy', authorize('owner', 'admin', 'editor'), aiRateLimiter, ctrl.weeklyStrategy);
router.get('/recommendations', ctrl.businessRecommendations);
router.get('/conversations', ctrl.listAIConversations);
router.get('/conversations/:id', ctrl.getAIConversation);
router.delete('/conversations/:id', authorize('owner', 'admin', 'editor'), ctrl.deleteAIConversation);
router.post('/brain/chat', authorize('owner', 'admin', 'editor'), aiRateLimiter, validate(aiBrainSchema), ctrl.chatWithBrain);
router.get('/knowledge', ctrl.listBrandKnowledge);
router.post('/knowledge', authorize('owner', 'admin'), ctrl.upsertBrandKnowledge);

export default router;
