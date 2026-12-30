import { Router } from 'express';
import * as ctrl from '../controllers/prospectsController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { csvUpload } from '../middleware/upload.js';
import { aiRateLimiter } from '../middleware/rateLimiter.js';
import { validate } from '../middleware/validate.js';
import {
  bulkIdsSchema,
  createProspectSchema,
  discoverProspectsSchema,
  duplicateResolutionSchema,
  importDiscoveredProspectsSchema,
  prospectNoteSchema,
  prospectStatusSchema,
  updateProspectInstagramSchema,
  updateProspectSchema,
} from '../validators/schemas.js';

const router = Router();
router.use(authenticate, csrfProtect);

router.get('/', ctrl.listProspects);
router.get('/discovery/status', ctrl.getProspectDiscoveryStatus);
router.post(
  '/discover',
  authorize('owner', 'admin', 'editor'),
  validate(discoverProspectsSchema),
  ctrl.runProspectDiscovery
);
router.post(
  '/discover/import',
  authorize('owner', 'admin', 'editor'),
  validate(importDiscoveredProspectsSchema),
  ctrl.importDiscoveredProspects
);
router.post(
  '/bulk-delete',
  authorize('owner', 'admin'),
  validate(bulkIdsSchema),
  ctrl.bulkDeleteProspects
);
router.post(
  '/bulk-analyze',
  authorize('owner', 'admin', 'editor'),
  aiRateLimiter,
  validate(bulkIdsSchema),
  ctrl.bulkAnalyzeProspects
);
router.get('/export/csv', ctrl.exportProspectsCsv);
router.post('/import/csv', authorize('owner', 'admin', 'editor'), csvUpload.single('file'), ctrl.importProspectsCsv);
router.get('/:id', ctrl.getProspect);
router.post('/', authorize('owner', 'admin', 'editor'), validate(createProspectSchema), ctrl.createProspect);
router.patch('/:id', authorize('owner', 'admin', 'editor'), validate(updateProspectSchema), ctrl.updateProspect);
router.patch(
  '/:id/instagram',
  authorize('owner', 'admin', 'editor'),
  validate(updateProspectInstagramSchema),
  ctrl.updateProspectInstagram
);
router.patch(
  '/:id/duplicate',
  authorize('owner', 'admin', 'editor'),
  validate(duplicateResolutionSchema),
  ctrl.resolveProspectDuplicate
);
router.patch('/:id/status', authorize('owner', 'admin', 'editor'), validate(prospectStatusSchema), ctrl.updateProspectStatus);
router.post('/:id/notes', authorize('owner', 'admin', 'editor'), validate(prospectNoteSchema), ctrl.addProspectNote);
router.post('/:id/analyze', authorize('owner', 'admin', 'editor'), aiRateLimiter, ctrl.analyzeProspect);
router.post('/:id/outreach', authorize('owner', 'admin', 'editor'), aiRateLimiter, ctrl.generateProspectOutreach);
router.post('/:id/research', authorize('owner', 'admin', 'editor'), ctrl.researchProspectWebsite);
router.delete('/:id', authorize('owner', 'admin'), ctrl.deleteProspect);

export default router;
