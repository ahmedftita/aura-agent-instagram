import { Router } from 'express';
import * as ctrl from '../controllers/conversationsController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';

const router = Router();
router.use(authenticate, csrfProtect);

router.patch('/:id', authorize('owner', 'admin', 'editor'), ctrl.updateMessageDraft);
router.post('/:id/submit-approval', authorize('owner', 'admin', 'editor'), ctrl.submitMessageForApproval);
router.post('/:id/reject', authorize('owner', 'admin', 'editor'), ctrl.rejectDraftMessage);

export default router;
