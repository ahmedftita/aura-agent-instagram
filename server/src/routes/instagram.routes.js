import { Router } from 'express';
import * as ctrl from '../controllers/instagramController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';

const router = Router();

// Public OAuth callbacks called directly by Meta (protected by HMAC-signed `state` CSRF verification).
// `/auth/callback` is the primary Unified Login callback URI; `/oauth/callback` stays as a backward-compatible alias.
router.get('/auth/callback', ctrl.oauthCallback);
router.get('/oauth/callback', ctrl.oauthCallback);

router.use(authenticate, csrfProtect);
router.get('/status', ctrl.getStatus);
router.get('/diagnostic', authorize('owner', 'admin'), ctrl.getDiagnostic);
router.get('/auth/start', authorize('owner', 'admin'), ctrl.startOAuth);
router.post('/oauth/start', authorize('owner', 'admin'), ctrl.startOAuth);
router.post('/demo/connect', authorize('owner', 'admin'), ctrl.connectDemo);
router.post('/disconnect', authorize('owner', 'admin'), ctrl.disconnect);
router.post('/insights/sync', authorize('owner', 'admin', 'editor'), ctrl.syncInsights);

export default router;
