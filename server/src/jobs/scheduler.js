import cron from 'node-cron';
import env from '../config/env.js';
import logger from '../config/logger.js';
import { Approval, Content, Prospect } from '../models/index.js';
import { createNotification } from '../services/notificationService.js';
import { generateBusinessRecommendations } from '../services/aiService.js';
import { getAnalyticsSummary } from '../services/analyticsService.js';
import { executeApprovedAction } from '../services/approvalService.js';
import { validateInstagramMedia } from '../services/mediaValidationService.js';
import { getActiveAccount } from '../services/instagramService.js';
import { shouldSkipAutoCatchUp, syncInstagramConversations } from '../services/instagramSyncService.js';
import { logActivity } from '../utils/audit.js';

// Scheduled automation engine.
// Prepares reminders, reports and recommendations ONLY.
// NEVER sends cold DMs or publishes unapproved content.
// Only executes scheduled publications that ALREADY hold status === 'APPROVED'.

let started = false;
const tasks = [];

export async function runFollowUpRemindersJob() {
  const now = new Date();
  const dueProspects = await Prospect.find({
    nextFollowUpAt: { $lte: now },
    status: { $nin: ['CLIENT', 'LOST'] },
  })
    .limit(20)
    .select('businessName city nextFollowUpAt status')
    .lean();

  if (dueProspects.length > 0) {
    await createNotification({
      type: 'follow_up_due',
      title: `${dueProspects.length} relance(s) à planifier`,
      message: dueProspects
        .slice(0, 3)
        .map((p) => p.businessName)
        .join(', '),
      link: '/crm',
      metadata: { count: dueProspects.length },
    });
    await logActivity({
      actorType: 'scheduler',
      action: 'job.follow_up_reminders',
      description: `${dueProspects.length} rappel(s) de relance générés.`,
    });
  }
  return dueProspects.length;
}

export async function runContentCalendarReminderJob() {
  const in24h = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const upcoming = await Content.find({
    scheduledAt: { $gte: new Date(), $lte: in24h },
    status: { $in: ['draft', 'pending_approval', 'approved', 'scheduled'] },
  })
    .select('title type status scheduledAt')
    .lean();

  if (upcoming.length > 0) {
    await createNotification({
      type: 'content_reminder',
      title: `${upcoming.length} publication(s) prévue(s) sous 24h`,
      message: upcoming
        .slice(0, 3)
        .map((c) => `${c.title} (${c.status})`)
        .join(', '),
      link: '/calendar',
    });
  }

  // Only execute scheduled approvals that are EXPLICITLY APPROVED by a human AND carry valid public HTTPS media
  const dueApproved = await Approval.find({
    actionType: 'scheduled_publish',
    status: 'APPROVED',
    scheduledFor: { $lte: new Date() },
  }).limit(10);

  let executedApproved = 0;
  let blockedNeedsMedia = 0;

  for (const app of dueApproved) {
    if (app.refModel === 'Content' && app.refId) {
      const contentDoc = await Content.findById(app.refId);
      if (!contentDoc) continue;
      const validation = await validateInstagramMedia(contentDoc, { checkAccessibility: true });
      if (!validation.valid) {
        contentDoc.status = 'NEEDS_MEDIA';
        contentDoc.errorMessage = validation.message;
        contentDoc.mediaValidation = {
          valid: false,
          checkedAt: new Date(),
          reasonCode: validation.code,
          message: validation.message,
          errors: validation.errors,
        };
        await contentDoc.save();

        app.status = 'FAILED';
        app.executedAt = new Date();
        app.ineligibleReasonCode = validation.code;
        app.executionResult = {
          success: false,
          mode: 'blocked',
          code: validation.code,
          externalId: '',
          message: `Scheduler : aucune requête envoyée à Meta. ${validation.message}`,
        };
        await app.save();

        await createNotification({
          type: 'content_needs_media',
          title: 'Publication programmée en attente de média',
          message: `${contentDoc.title} — ${validation.message}`,
          link: '/content',
        });
        await logActivity({
          actorType: 'scheduler',
          action: 'content.needs_media',
          entityType: 'Content',
          entityId: contentDoc._id,
          description: `Publication programmée passée en NEEDS_MEDIA (${validation.code}) : ${contentDoc.title}`,
        });
        blockedNeedsMedia += 1;
        continue;
      }
    }
    await executeApprovedAction({ approvalId: app._id, actorUser: null });
    executedApproved += 1;
  }

  return { reminders: upcoming.length, executedApproved, blockedNeedsMedia };
}

export async function runWeeklyReportJob() {
  const summary = await getAnalyticsSummary({ days: 7 });
  const rec = await generateBusinessRecommendations({
    stats: {
      pendingApprovals: summary.funnel.pendingApprovals,
      qualifiedProspects: summary.funnel.qualified,
      unrepliedConversations: 0,
    },
  });

  await createNotification({
    type: 'weekly_report',
    title: 'Rapport hebdomadaire AuraDigital prêt',
    message: `${summary.funnel.acquired} prospect(s) acquis, ${summary.funnel.messagesSent} DM envoyé(s), ${summary.funnel.converted} client(s).`,
    link: '/analytics',
    metadata: { recommendations: rec.data.recommendations },
  });

  await logActivity({
    actorType: 'scheduler',
    action: 'job.weekly_report',
    description: 'Rapport hebdomadaire et recommandations IA générés.',
  });
  return summary;
}

export async function runInstagramSyncCatchUpJob() {
  const account = await getActiveAccount({ includeToken: false });
  if (shouldSkipAutoCatchUp(account)) {
    return { skipped: true };
  }
  return syncInstagramConversations({ mode: 'incremental', maxPages: 3 });
}

export function startScheduler() {
  if (started || !env.ENABLE_SCHEDULER || env.NODE_ENV === 'test') return;
  started = true;

  const tz = { timezone: env.TIMEZONE };

  // Follow-up reminders every morning at 09:00 Africa/Tunis
  tasks.push(cron.schedule('0 9 * * *', () => runFollowUpRemindersJob().catch((err) => logger.error('Follow-up job failed', { err })), tz));

  // Content reminders + execution of explicitly APPROVED scheduled items every 30 min
  tasks.push(cron.schedule('*/30 * * * *', () => runContentCalendarReminderJob().catch((err) => logger.error('Calendar job failed', { err })), tz));

  // Weekly analytics report + AI recommendations every Monday at 08:30
  tasks.push(cron.schedule('30 8 * * 1', () => runWeeklyReportJob().catch((err) => logger.error('Weekly report job failed', { err })), tz));

  // Incremental Instagram Inbox catch-up sync every 30 min (skipped automatically when hard-blocked by Meta permissions/settings)
  tasks.push(cron.schedule('*/30 * * * *', () => runInstagramSyncCatchUpJob().catch((err) => logger.error('Instagram catch-up sync failed', { err })), tz));

  logger.info('Automation scheduler started', { timezone: env.TIMEZONE, jobs: tasks.length });
}

export function stopScheduler() {
  tasks.forEach((t) => t.stop());
  tasks.length = 0;
  started = false;
}
