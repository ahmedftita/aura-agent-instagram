import React, { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import AppLayout from './components/layout/AppLayout';
import { LoadingSpinner } from './components/ui';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';

// Route-level code splitting for faster mobile loads over cellular networks
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const AssistantPage = lazy(() => import('./pages/AssistantPage'));
const ProspectHunterPage = lazy(() => import('./pages/ProspectHunterPage'));
const CrmPage = lazy(() => import('./pages/CrmPage'));
const InboxPage = lazy(() => import('./pages/InboxPage'));
const ContentStudioPage = lazy(() => import('./pages/ContentStudioPage'));
const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage'));
const CampaignsPage = lazy(() => import('./pages/CampaignsPage'));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-ivory-100">
        <LoadingSpinner label="Initialisation de AuraDigital..." />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

function LazyPage({ children }) {
  return (
    <Suspense fallback={<LoadingSpinner label="Chargement du module..." />}>
      {children}
    </Suspense>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<LazyPage><DashboardPage /></LazyPage>} />
        <Route path="assistant" element={<LazyPage><AssistantPage /></LazyPage>} />
        <Route path="prospect-hunter" element={<LazyPage><ProspectHunterPage /></LazyPage>} />
        <Route path="crm" element={<LazyPage><CrmPage /></LazyPage>} />
        <Route path="inbox" element={<LazyPage><InboxPage /></LazyPage>} />
        <Route path="content-studio" element={<LazyPage><ContentStudioPage /></LazyPage>} />
        <Route path="calendar" element={<LazyPage><CalendarPage /></LazyPage>} />
        <Route path="approvals" element={<LazyPage><ApprovalsPage /></LazyPage>} />
        <Route path="campaigns" element={<LazyPage><CampaignsPage /></LazyPage>} />
        <Route path="analytics" element={<LazyPage><AnalyticsPage /></LazyPage>} />
        <Route path="settings" element={<LazyPage><SettingsPage /></LazyPage>} />
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
