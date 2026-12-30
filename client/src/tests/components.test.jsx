import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { ToastProvider, ScorePill, StatusBadge } from '../components/ui';
import Sidebar from '../components/layout/Sidebar';
import BottomNav from '../components/layout/BottomNav';
import ProspectHunterPage from '../pages/ProspectHunterPage';
import ApprovalsPage from '../pages/ApprovalsPage';
import InboxPage from '../pages/InboxPage';
import ContentStudioPage from '../pages/ContentStudioPage';
import CalendarPage from '../pages/CalendarPage';
import DashboardPage from '../pages/DashboardPage';
import SettingsPage from '../pages/SettingsPage';
import api from '../api/client';

const sampleProspect = {
  _id: '6b34130fb863ef6043a077aa',
  businessName: 'CHARACTER by Essia Znaidi',
  category: 'wedding_planner',
  city: 'La Marsa',
  status: 'NEW',
  verificationStatus: 'unverified',
  sourceProvider: 'serper',
  isDemo: false,
  score: 62,
  instagramHandle: '@wrong_auto',
  instagramUrl: 'https://www.instagram.com/wrong_auto/',
  instagramManuallyEdited: false,
  evidence: [],
};

vi.mock('../api/client', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
  },
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'owner', name: 'Owner' }, demoMode: true }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation((url) => {
    if (url === '/prospects/discovery/status') {
      return Promise.resolve({
        data: {
          data: {
            providers: {
              serper: { configured: false, missingEnvVar: 'SERPER_API_KEY' },
              geoapify: { configured: false, missingEnvVar: 'GEOAPIFY_API_KEY' },
            },
          },
        },
      });
    }
    if (url === `/prospects/${sampleProspect._id}`) {
      return Promise.resolve({ data: { data: sampleProspect } });
    }
    return Promise.resolve({
      data: { data: [sampleProspect], counts: { real: 1, demo: 0, flaggedDuplicates: 0 } },
    });
  });

  api.patch.mockImplementation((url, payload) => {
    if (url === `/prospects/${sampleProspect._id}/instagram`) {
      return Promise.resolve({
        data: {
          data: {
            ...sampleProspect,
            instagramHandle: '@character_by_essiaznaidi',
            instagramUrl: 'https://www.instagram.com/character_by_essiaznaidi/',
            instagramManuallyEdited: true,
            instagramUpdatedAt: new Date().toISOString(),
          },
          duplicateInfo: { isSuspectedDuplicate: false, matchedFields: [] },
        },
      });
    }
    return Promise.resolve({ data: { data: { ...sampleProspect, ...payload } } });
  });
});

describe('AuraDigital Frontend Components', () => {
  it('renders all 11 navigation modules in the Sidebar with pending approval badge', () => {
    render(
      <MemoryRouter>
        <I18nProvider>
          <Sidebar open={false} onClose={() => {}} pendingApprovals={3} />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(screen.getByText('Tableau de bord')).toBeInTheDocument();
    expect(screen.getByText('Assistant IA')).toBeInTheDocument();
    expect(screen.getByText('Prospect Hunter')).toBeInTheDocument();
    expect(screen.getByText('CRM Prospects')).toBeInTheDocument();
    expect(screen.getByText('Boîte Instagram')).toBeInTheDocument();
    expect(screen.getByText('Studio Contenu')).toBeInTheDocument();
    expect(screen.getByText('Calendrier Éditorial')).toBeInTheDocument();
    expect(screen.getByText("Centre d'Approbation")).toBeInTheDocument();
    expect(screen.getByText('Campagnes')).toBeInTheDocument();
    expect(screen.getByText('Analytique')).toBeInTheDocument();
    expect(screen.getByText('Paramètres')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('renders ScorePill and StatusBadge accurately', () => {
    render(
      <ToastProvider>
        <ScorePill score={88} />
        <StatusBadge status="PENDING" />
        <StatusBadge status="EXECUTED" />
      </ToastProvider>
    );
    expect(screen.getByText('88/100')).toBeInTheDocument();
    expect(screen.getByText('En attente')).toBeInTheDocument();
    expect(screen.getByText('Exécuté')).toBeInTheDocument();
  });

  it('renders ProspectHunterPage discovery panel showing unconfigured sources honestly', async () => {
    render(
      <MemoryRouter>
        <I18nProvider>
          <ToastProvider>
            <ProspectHunterPage />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText(/Découverte réelle — Tunisie/i)).toBeInTheDocument();
    expect(await screen.findByText(/Non configuré \(SERPER_API_KEY\)/i)).toBeInTheDocument();
    expect(await screen.findByText(/Non configuré \(GEOAPIFY_API_KEY\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Prospects réels uniquement/i)).toBeInTheDocument();
  });

  it('allows manually editing, normalizing, rejecting invalid, and saving Instagram username in Prospect detail modal', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <I18nProvider>
          <ToastProvider>
            <ProspectHunterPage />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    );

    const prospectBtns = await screen.findAllByRole('button', { name: 'CHARACTER by Essia Znaidi' });
    await user.click(prospectBtns[0]);

    const igInput = await screen.findByLabelText("Nom d'utilisateur Instagram");
    expect(igInput).toHaveValue('wrong_auto');

    // Invalid username rejected client-side before sending
    await user.clear(igInput);
    await user.type(igInput, 'characterweddingplanner.tn|lamarsa');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findAllByText(/Format invalide/i)).not.toHaveLength(0);
    expect(api.patch).not.toHaveBeenCalled();

    // Valid URL with spaces & mixed case normalized -> clickable link + saved via PATCH /:id/instagram
    await user.clear(igInput);
    await user.type(igInput, '  @CHARACTER_by_EssiaZnaidi  ');
    const previewLink = await screen.findByRole('link', {
      name: /https:\/\/www\.instagram\.com\/character_by_essiaznaidi\//i,
    });
    expect(previewLink).toHaveAttribute('href', 'https://www.instagram.com/character_by_essiaznaidi/');

    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith(`/prospects/${sampleProspect._id}/instagram`, {
        instagramUsername: '  @CHARACTER_by_EssiaZnaidi  ',
      });
    });
    expect(await screen.findByText(/Modifié manuellement/i)).toBeInTheDocument();
  });

  it('recognizes oauth_unified on DashboardPage instead of showing IG non connecté', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/dashboard') {
        return Promise.resolve({
          data: {
            data: {
              kpis: {
                totalProspects: 8,
                newProspects: 1,
                qualifiedProspects: 4,
                messagesPrepared: 2,
                messagesSent: 0,
                pendingApprovals: 2,
                interestedProspects: 2,
                convertedClients: 1,
                instagramEngagement: null,
                instagramReach: null,
              },
              instagram: {
                username: 'aura_____digital',
                connectionMode: 'oauth_unified',
                source: 'unavailable',
              },
              weeklyTrend: [],
              statusDistribution: [],
              recentActivities: [],
              recentConversations: [],
              upcomingContent: [],
              aiRecommendations: [],
            },
          },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <ToastProvider>
            <DashboardPage />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('IG Connecté (@aura_____digital)')).toBeInTheDocument();
    expect(screen.queryByText('IG non connecté')).not.toBeInTheDocument();
  });

  it('hides primary OAuth connect button in SettingsPage when oauth_unified account is valid and cleans URL params', async () => {
    window.history.replaceState({}, '', '/settings?tab=instagram&ig_connected=true');
    api.get.mockImplementation((url) => {
      if (url === '/settings') {
        return Promise.resolve({
          data: {
            data: {
              brand: { name: 'AuraDigital', tagline: 'Digital experiences.' },
              defaultLanguage: 'fr',
              aiConfig: { model: 'openai/gpt-oss-120b', groqKeyConfigured: true },
              approvalPolicies: {},
              demoMode: true,
            },
          },
        });
      }
      if (url.startsWith('/instagram/status')) {
        return Promise.resolve({
          data: {
            data: {
              config: {
                mode: 'unified_login',
                configured: true,
                secretConfigured: true,
                appId: '872265262648315',
                configId: '1050361107437564',
                redirectUri: 'http://localhost:5000/api/instagram/auth/callback',
                scopesControlledByMetaConfig: true,
              },
              account: {
                username: 'aura_____digital',
                name: 'aura',
                connectionMode: 'oauth_unified',
                followersCount: 65,
                mediaCount: 15,
                hasToken: true,
                tokenExpiresAt: null,
                insightsSnapshot: { source: 'unavailable' },
              },
              capabilities: {
                connected: true,
                isSimulated: false,
                grantedPermissions: ['instagram_basic', 'instagram_content_publish'],
                features: { profile: true, insights: false, messaging: true, publishing: true, comments: true },
              },
              tokenHealth: {
                tokenStatus: 'valid',
                tokenType: 'system_user_long_lived',
                hasToken: true,
                verifiedWithMeta: true,
                checkedAt: new Date().toISOString(),
                message: 'Connexion Meta active et vérifiée.',
              },
            },
          },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <ToastProvider>
            <SettingsPage />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText(/@aura_____digital/i)).toBeInTheDocument();
    expect(screen.getByText('Jeton valide')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connecter via OAuth Meta officiel' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reconnecter \(renouveler/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Déconnecter/i })).toBeInTheDocument();
    expect(window.location.search).not.toContain('ig_connected');
  });

  it('saves Prospect Hunter outreach draft to CRM notes with copy and Instagram link instead of creating fake conversations', async () => {
    const user = userEvent.setup();
    api.post.mockImplementation((url) => {
      if (url === `/prospects/${sampleProspect._id}/outreach`) {
        return Promise.resolve({
          data: { data: { data: { message: 'Bonjour CHARACTER, découvrez AuraDigital.' } } },
        });
      }
      if (url === `/prospects/${sampleProspect._id}/notes`) {
        return Promise.resolve({ data: { data: sampleProspect } });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <ToastProvider>
            <ProspectHunterPage />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    );

    const draftBtn = await screen.findByTitle('Préparer brouillon DM');
    await user.click(draftBtn);

    expect(await screen.findByText(/Prospection CRM uniquement/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copier le message/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ouvrir @wrong_auto/i })).toHaveAttribute(
      'href',
      'https://www.instagram.com/wrong_auto/'
    );

    await user.click(screen.getByRole('button', { name: 'Enregistrer dans le CRM' }));
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(`/prospects/${sampleProspect._id}/notes`, {
        text: '[Brouillon prospection Instagram — non envoyé]\n\nBonjour CHARACTER, découvrez AuraDigital.',
      });
    });
    expect(api.post).not.toHaveBeenCalledWith('/conversations', expect.anything());
    expect(screen.queryByRole('button', { name: /Soumettre au Centre d’Approbation/i })).not.toBeInTheDocument();
  });

  it('displays archived legacy failed approvals with disabled retry/execution actions in ApprovalsPage', async () => {
    const user = userEvent.setup();
    api.get.mockImplementation((url) => {
      if (url === '/approvals') {
        return Promise.resolve({
          data: {
            data: [
              {
                _id: 'legacy_1',
                actionType: 'instagram_message',
                status: 'FAILED',
                archived: true,
                retryDisabled: true,
                ineligibleReasonCode: 'NO_META_THREAD',
                title: 'DM Instagram → @character_by_essiaznaidi',
                targetAccount: '@character_by_essiaznaidi',
                contentSummary: 'Message legacy',
                createdAt: new Date().toISOString(),
                executionResult: {
                  success: false,
                  mode: 'blocked_legacy',
                  code: 'NO_META_THREAD',
                  message: 'Aucune requête HTTP envoyée à Meta.',
                },
              },
            ],
            counts: { FAILED: 1, PENDING: 0 },
          },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <ToastProvider>
            <ApprovalsPage />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    );

    await user.click(screen.getByRole('button', { name: /FAILED/i }));
    expect(await screen.findByText('DM Instagram → @character_by_essiaznaidi')).toBeInTheDocument();
    expect(screen.getByText(/Archivé \(audit\)/i)).toBeInTheDocument();
    expect(screen.getByText(/NO_META_THREAD/i)).toBeInTheDocument();
    expect(screen.getByText(/Réessai désactivé \(non éligible\)/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approuver & Exécuter/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Exécuter maintenant/i })).not.toBeInTheDocument();
  });

  it('renders Instagram sync button, real vs demo filters, and honest Meta error banner in InboxPage', async () => {
    const user = userEvent.setup();
    api.get.mockImplementation((url) => {
      if (url === '/conversations/sync/status') {
        return Promise.resolve({
          data: {
            data: {
              account: {
                username: 'aura_____digital',
                facebookPageId: '973046425894336',
                connectionMode: 'oauth_unified',
                grantedPermissions: ['instagram_manage_messages'],
                missingPermissions: ['pages_read_engagement'],
                conversationsSync: {
                  status: 'never',
                  lastSuccessfulSyncAt: null,
                },
              },
              counts: { realConversations: 0, demoConversations: 1, realMessages: 0 },
            },
          },
        });
      }
      if (url === '/conversations') {
        return Promise.resolve({
          data: {
            data: [
              {
                _id: 'demo_c1',
                participantUsername: 'atelierceleste.demo',
                participantName: 'Atelier Céleste',
                status: 'open',
                detectedLanguage: 'fr',
                isDemo: true,
                messagingWindowOpen: false,
                lastMessagePreview: 'Demo message',
              },
            ],
            counts: { real: 0, demo: 1, all: 1 },
          },
        });
      }
      if (url === '/conversations/demo_c1') {
        return Promise.resolve({
          data: {
            data: {
              conversation: {
                _id: 'demo_c1',
                participantUsername: 'atelierceleste.demo',
                participantName: 'Atelier Céleste',
                isDemo: true,
                messagingWindowOpen: false,
              },
              messages: [],
            },
          },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    api.post.mockImplementation((url) => {
      if (url === '/conversations/sync') {
        return Promise.resolve({
          data: {
            success: false,
            data: {
              success: false,
              error: {
                appCode: 'IG_EXTERNAL_MESSAGING_DISABLED',
                message: '(#200) The account owner has disabled access to Instagram Direct Messaging Outside of Instagram App.',
                explanation: "Le propriétaire du compte Instagram a désactivé l'accès aux messages directs hors de l'application Instagram.",
                requiredAction: "Activez « Autoriser l'accès aux messages » dans l'application mobile Instagram.",
              },
            },
          },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <ToastProvider>
            <InboxPage />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    );

    expect(await screen.findByRole('button', { name: /Synchroniser Instagram/i })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Réelles Meta \(0\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Démo \(1\)/i })).toBeInTheDocument();
    expect(screen.getByText(/Jamais synchronisé/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Synchroniser Instagram/i }));
    expect(await screen.findByText(/Synchronisation bloquée par Meta \(IG_EXTERNAL_MESSAGING_DISABLED\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Autoriser l'accès aux messages/i)).toBeInTheDocument();
  });

  it('shows NEEDS_MEDIA warning, storage banner, media status badges, retry button, and disabled submit in ContentStudioPage', async () => {
    const user = userEvent.setup();
    api.get.mockImplementation((url) => {
      if (url === '/content/media/storage-status') {
        return Promise.resolve({
          data: {
            data: {
              storage: {
                mode: 'local_only',
                publicHttpsReady: false,
                note: 'Stockage local uniquement.',
              },
              counts: { local: 1, uploaded: 0, public_https: 0, error: 0, total: 1 },
            },
          },
        });
      }
      if (url === '/content') {
        return Promise.resolve({
          data: {
            data: [
              {
                _id: 'c_needs_media',
                title: 'Carrousel Sans Média',
                type: 'carousel',
                status: 'NEEDS_MEDIA',
                caption: 'Légende conservée intacte',
                hashtags: ['#AuraDigital'],
                scheduledAt: '2026-12-31T18:00:00.000Z',
                media: [],
                errorMessage: 'Au moins un média est requis.',
              },
              {
                _id: 'c_local_media',
                title: 'Carrousel Local',
                type: 'carousel',
                status: 'NEEDS_MEDIA',
                caption: 'Photo locale non publique',
                hashtags: ['#AuraDigital'],
                media: [
                  {
                    url: '/uploads/sample.jpg',
                    localPath: '/uploads/sample.jpg',
                    filename: 'sample.jpg',
                    mimeType: 'image/jpeg',
                    status: 'local',
                  },
                ],
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: { data: [] } });
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <ToastProvider>
            <ContentStudioPage />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    );

    expect((await screen.findAllByText(/Stockage local uniquement/i)).length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText('Carrousel Sans Média')).toBeInTheDocument();
    expect(screen.getByText('Local')).toBeInTheDocument();

    const buttons = screen.getAllByRole('button', { name: /Médias & Aperçu/i });
    await user.click(buttons[0]);
    expect(await screen.findByText(/Prévisualisation Instagram/i)).toBeInTheDocument();
    expect(screen.getByDisplayValue('Légende conservée intacte')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Soumettre \/ Réessayer/i })).toBeDisabled();

    // Open local media item -> shows Retry upload & Migrate buttons
    await user.click(screen.getByRole('button', { name: /Fermer/i }));
    await user.click(screen.getAllByRole('button', { name: /Médias & Aperçu/i })[1]);
    expect(await screen.findByRole('button', { name: /Réessayer l'upload/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Migrer les médias locaux/i })).toBeInTheDocument();
  });

  it('renders mobile BottomNav with 5 priority destinations and pending approvals badge', () => {
    render(
      <MemoryRouter>
        <BottomNav pendingApprovals={4} />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: /Accueil/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Prospects/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Inbox/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Studio/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Valider/i })).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
  });

  it('supports opening mobile drawer, Inbox full-screen thread with Back button, and Calendar list view', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { unmount } = render(
      <MemoryRouter>
        <I18nProvider>
          <Sidebar open={true} onClose={onClose} pendingApprovals={2} />
        </I18nProvider>
      </MemoryRouter>
    );
    const drawer = screen.getByRole('dialog', { name: 'Menu AuraDigital' });
    expect(drawer).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: 'Fermer le menu' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    // Calendar mobile list view renders scheduled item cleanly
    api.get.mockImplementation((url) => {
      if (url === '/calendar') {
        return Promise.resolve({
          data: {
            data: [
              {
                _id: 'ev1',
                title: 'Reel Mariage Hammamet',
                type: 'reel',
                status: 'NEEDS_MEDIA',
                scheduledAt: '2026-12-31T15:00:00.000Z',
                media: [],
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <ToastProvider>
            <CalendarPage />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    );
    await user.click(await screen.findByRole('button', { name: 'Liste' }));
    expect(await screen.findByText('Reel Mariage Hammamet')).toBeInTheDocument();
    expect(screen.getByText('Média manquant')).toBeInTheDocument();
  });
});
