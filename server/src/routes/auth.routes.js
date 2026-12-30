import { Router } from 'express';
import * as ctrl from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { authRateLimiter } from '../middleware/rateLimiter.js';
import { validate } from '../middleware/validate.js';
import { changePasswordSchema, loginSchema, registerSchema, updateProfileSchema } from '../validators/schemas.js';

const router = Router();

router.post('/register', authRateLimiter, validate(registerSchema), ctrl.register);
router.post('/login', authRateLimiter, validate(loginSchema), ctrl.login);
router.post('/logout', authenticate, csrfProtect, ctrl.logout);
router.get('/me', authenticate, ctrl.me);
router.patch('/profile', authenticate, csrfProtect, validate(updateProfileSchema), ctrl.updateProfile);
router.post('/change-password', authenticate, csrfProtect, validate(changePasswordSchema), ctrl.changePassword);

export default router;
