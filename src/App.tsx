import { useEffect, useState } from 'react';
import { useTripStore } from './store/useTripStore';
import { useIsMobile } from './hooks/useIsMobile';
import { useCloudSyncController } from './hooks/useCloudSyncController';
import { TopHeader } from './components/TopHeader';
import { SharedTripBanner } from './components/SharedTripBanner';
import { ResizableSplitLayout } from './components/ResizableSplitLayout';
import { MobileAppShell } from './components/MobileAppShell';
import { MapCanvas } from './components/MapCanvas';
import { Workspace } from './components/Workspace';
import { PlaceDetailPage } from './components/PlaceDetailPage';
import { PlaceDetailDrawer } from './components/PlaceDetailDrawer';
import { SettingsModal } from './components/SettingsModal';
import { ExportModal } from './components/ExportModal';
import { ShareModal } from './components/ShareModal';
import { CloudConflictModal } from './components/CloudConflictModal';
import { PrintItineraryView } from './components/PrintItineraryView';
import { ToastBar } from './components/ToastBar';
import { decodeTripFromShareInput } from './utils/shareCodec';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function App() {
  const isMobile = useIsMobile(768);
  const layoutMode = useTripStore((s) => s.layoutMode);
  const splitRatio = useTripStore((s) => s.splitRatio);
  const setSplitRatio = useTripStore((s) => s.setSplitRatio);
  const enterSharedPreview = useTripStore((s) => s.enterSharedPreview);
  const showToast = useTripStore((s) => s.showToast);

  const cloud = useCloudSyncController();

  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number } | null>(
    { lat: 35.68, lng: 139.75 }
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);

  // Capture Android/Chrome PWA install prompt when available
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () =>
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  const handleTriggerInstall = async () => {
    if (!deferredInstallPrompt) return;
    await deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      showToast('已开始添加到手机桌面', 'success');
    }
    setDeferredInstallPrompt(null);
  };

  // Detect & decode shared trip links (#share=d3... / d2... / u2... / d1... / u1...) on mount and hash change
  useEffect(() => {
    const checkShareHash = async () => {
      const hash = window.location.hash;
      if (!hash || !hash.includes('share=')) return;
      try {
        const shared = await decodeTripFromShareInput(hash);
        if (shared) {
          enterSharedPreview(shared);
        }
      } catch (err) {
        showToast(
          (err as Error).message || '好友分享的行程链接无效或已损坏',
          'error'
        );
      }
    };

    checkShareHash();
    window.addEventListener('hashchange', checkShareHash);
    return () => window.removeEventListener('hashchange', checkShareHash);
  }, [enterSharedPreview, showToast]);

  const mapNode = <MapCanvas onMapCenterChange={setMapCenter} />;

  return (
    <>
      <div className="no-print fixed inset-0 flex flex-col overflow-hidden bg-slate-50">
        <TopHeader
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenExport={() => setExportOpen(true)}
          onOpenShare={() => setShareOpen(true)}
        />

        <SharedTripBanner />

        {isMobile ? (
          <MobileAppShell
            mapSlot={mapNode}
            mapCenter={mapCenter}
            onOpenShare={() => setShareOpen(true)}
            onOpenExport={() => setExportOpen(true)}
          />
        ) : (
          <ResizableSplitLayout
            mode={layoutMode}
            ratio={splitRatio}
            onRatioChange={setSplitRatio}
            primary={mapNode}
            secondary={<Workspace mapCenter={mapCenter} />}
          />
        )}

        <PlaceDetailPage />
        <PlaceDetailDrawer />
        <SettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          cloud={cloud}
          deferredInstallPrompt={deferredInstallPrompt}
          onTriggerInstall={handleTriggerInstall}
        />
        <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} />
        <ShareModal open={shareOpen} onClose={() => setShareOpen(false)} />
        <CloudConflictModal
          onKeepRemote={cloud.resolveKeepRemote}
          onKeepLocal={cloud.resolveKeepLocal}
          onSaveLocalCopy={cloud.resolveSaveLocalCopy}
        />
        <ToastBar />
      </div>

      {/* Dedicated clean print / Save-as-PDF layout */}
      <PrintItineraryView />
    </>
  );
}
