import { Router } from 'express';
import * as ctrl from '../controllers/settingsController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { validate } from '../middleware/validate.js';
import { updateSettingsSchema } from '../validators/schemas.js';

const router = Router();
router.use(authenticate, csrfProtect);

router.get('/', ctrl.getSettings);
router.patch('/', authorize('owner', 'admin'), validate(updateSettingsSchema), ctrl.updateSettings);

export default router;
