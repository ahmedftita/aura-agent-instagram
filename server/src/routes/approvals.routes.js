import { Router } from 'express';
import * as ctrl from '../controllers/approvalsController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { validate } from '../middleware/validate.js';
import { approvalDecisionSchema } from '../validators/schemas.js';

const router = Router();
router.use(authenticate, csrfProtect);

router.get('/', ctrl.listApprovals);
router.get('/:id', ctrl.getApproval);
// Only owners & admins can approve, reject, or execute external actions!
router.post('/:id/approve', authorize('owner', 'admin'), validate(approvalDecisionSchema), ctrl.approveItem);
router.post('/:id/reject', authorize('owner', 'admin'), validate(approvalDecisionSchema), ctrl.rejectItem);
router.post('/:id/execute', authorize('owner', 'admin'), ctrl.executeItem);

export default router;
