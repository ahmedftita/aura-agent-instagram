import { Router } from 'express';
import * as ctrl from '../controllers/campaignsController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { validate } from '../middleware/validate.js';
import { createCampaignSchema, updateCampaignSchema } from '../validators/schemas.js';

const router = Router();
router.use(authenticate, csrfProtect);

router.get('/', ctrl.listCampaigns);
router.post('/', authorize('owner', 'admin', 'editor'), validate(createCampaignSchema), ctrl.createCampaign);
router.patch('/:id', authorize('owner', 'admin', 'editor'), validate(updateCampaignSchema), ctrl.updateCampaign);
router.post('/:id/submit-approval', authorize('owner', 'admin', 'editor'), ctrl.submitCampaignForApproval);
router.delete('/:id', authorize('owner', 'admin'), ctrl.deleteCampaign);

export default router;
