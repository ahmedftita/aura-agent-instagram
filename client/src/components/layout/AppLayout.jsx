import React, { useCallback, useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import BottomNav from './BottomNav';
import api from '../../api/client';

export default function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [igStatus, setIgStatus] = useState(null);

  const refreshIgStatus = useCallback(async ({ refresh = false } = {}) => {
    try {
      const res = await api.get(`/instagram/status${refresh ? '?refresh=true' : ''}`);
      setIgStatus(res.data.data);
      return res.data.data;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    const fetchPending = async () => {
      try {
        const res = await api.get('/approvals?status=PENDING');
        setPendingApprovals(res.data.counts?.PENDING ?? res.data.data?.length ?? 0);
      } catch {
        // ignore
      }
    };
    fetchPending();
    refreshIgStatus();
    const t = setInterval(fetchPending, 30000);
    return () => clearInterval(t);
  }, [refreshIgStatus]);

  return (
    <div className="min-h-[100dvh] flex bg-ivory-100">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        pendingApprovals={pendingApprovals}
      />
      <div className="flex-1 flex flex-col min-w-0">
        <Topbar onOpenMenu={() => setSidebarOpen(true)} igStatus={igStatus} />
        <main className="flex-1 px-3 sm:px-6 lg:px-8 pt-4 sm:pt-6 main-mobile-pad max-w-[1440px] w-full mx-auto min-w-0">
          <Outlet context={{ setPendingApprovals, igStatus, refreshIgStatus }} />
        </main>
      </div>
      <BottomNav pendingApprovals={pendingApprovals} />
    </div>
  );
}
