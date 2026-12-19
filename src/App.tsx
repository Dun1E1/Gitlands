import { useEffect } from "react";
import { inEditorHost } from "./lib/host";
import { PullsPanel } from "./ui/Pulls";
import { layoutClient } from "./layout/client";
import { useApp } from "./store";
import { FileTree } from "./ui/FileTree";
import { Minimap } from "./ui/Minimap";
import { RemoteDialog } from "./ui/OpenRemote";
import { Onboarding, Toasts, Welcome } from "./ui/Overlays";
import { ChangesPanel, CommitsPanel, LegendPanel, SettingsPanel } from "./ui/Panels";
import { Search } from "./ui/Search";
import { SidePanel } from "./ui/SidePanel";
import { Timeline } from "./ui/Timeline";
import { Tooltip } from "./ui/Tooltip";
import { TopBar } from "./ui/TopBar";
import { buildingStats } from "./world/Buildings";
import { routeStats } from "./world/routes";
import { tourView } from "./world/TourBus";
import { checkForUpdate } from "./lib/updater";
import { interiorView } from "./world/Interior";
import { quality } from "./world/Quality";
import { pinStats } from "./world/NotePins";
import { pullPinStats } from "./world/PullPins";
import { ToursMenu, TourGuide } from "./ui/Tour";
import { FileViewer } from "./ui/FileViewer";
import { NotesPanel } from "./ui/Notes";
import { trafficStats } from "./world/Traffic";
import { rig } from "./world/rig";
import { Scene } from "./world/Scene";
import { viewState } from "./world/viewState";

// Debug / E2E hook (read-only views of the live state).
declare global {
  interface Window {
    __gitlands?: unknown;
  }
}
window.__gitlands = {
  store: useApp,
  rig,
  viewState,
  layout: () => layoutClient(),
  buildings: buildingStats,
  traffic: trafficStats,
  routes: routeStats,
  tour: tourView,
  pins: pinStats,
  pullPins: pullPinStats,
  interior: interiorView,
  quality,
  labels: () => [...document.querySelectorAll<HTMLElement>(".labels .label")].filter((e) => e.style.display !== "none").map((e) => ({ text: e.dataset.label, path: e.dataset.path, cls: e.className })),
};

const sidebar = inEditorHost() && new URLSearchParams(window.location.search).get("view") === "sidebar";

export default function App() {
  const init = useApp((s) => s.init);
  const panel = useApp((s) => s.panel);
  const hasRepo = useApp((s) => s.worlds.length > 0);
  const flat = useApp((s) => s.settings.flat);
  const tree = useApp((s) => s.settings.tree);

  useEffect(() => {
    void init();
    // Look for a new version once things have settled (installed app only).
    const t = setTimeout(() => {
      if (useApp.getState().settings.checkUpdates) void checkForUpdate({ quiet: true });
    }, 4000);
    return () => clearTimeout(t);
  }, [init]);

  return (
    <div className={`app ${flat ? "flat" : ""} ${sidebar ? "sidebar-map" : ""}`}>
      {sidebar ? hasRepo && (
        <header className="topbar">
          <button className="btn" onClick={() => useApp.getState().flyHome()}>Home</button>
          <button className="btn" onClick={() => useApp.getState().setSearchOpen(true)}>Search</button>
        </header>
      ) : <TopBar />}
      <div className="workspace">
        {!sidebar && hasRepo && tree && <FileTree />}
        <main className="stage">
          {hasRepo && <Scene />}
          {!sidebar && hasRepo && <Minimap />}
          {panel === "changes" && <ChangesPanel />}
          {panel === "commits" && <CommitsPanel />}
          {panel === "legend" && <LegendPanel />}
          {panel === "settings" && <SettingsPanel />}
          {panel === "notes" && <NotesPanel />}
          {panel === "pulls" && <PullsPanel />}
          <SidePanel />
          {hasRepo && <ToursMenu />}
          {hasRepo && <TourGuide />}
          <Tooltip />
          <Welcome />
          {!sidebar && <Onboarding />}
          <Toasts />
        </main>
      </div>
      {!sidebar && hasRepo && <Timeline />}
      <Search />
      <RemoteDialog />
      <FileViewer />
    </div>
  );
}
