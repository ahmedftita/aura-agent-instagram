import { Router } from 'express';
import * as ctrl from '../controllers/contentController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { mediaUpload } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import { createContentSchema, updateContentSchema } from '../validators/schemas.js';

const router = Router();
router.use(authenticate, csrfProtect);

router.get('/', ctrl.listContent);
router.get('/media/storage-status', ctrl.getMediaStorageStatusHandler);
router.post('/upload', authorize('owner', 'admin', 'editor'), mediaUpload.array('media', 10), ctrl.uploadContentMedia);
router.get('/:id', ctrl.getContent);
router.post('/', authorize('owner', 'admin', 'editor'), validate(createContentSchema), ctrl.createContent);
router.patch('/:id', authorize('owner', 'admin', 'editor'), validate(updateContentSchema), ctrl.updateContent);
router.post('/:id/validate-media', authorize('owner', 'admin', 'editor'), ctrl.validateContentMedia);
router.post('/:id/media/:mediaIndex/retry-upload', authorize('owner', 'admin', 'editor'), ctrl.retryMediaUploadHandler);
router.post('/:id/media/migrate', authorize('owner', 'admin', 'editor'), ctrl.migrateContentMediaHandler);
router.post('/:id/submit-approval', authorize('owner', 'admin', 'editor'), ctrl.submitContentForApproval);
router.post('/:id/retry', authorize('owner', 'admin', 'editor'), ctrl.retryContentPublishing);
router.delete('/:id', authorize('owner', 'admin'), ctrl.deleteContent);

export default router;
