import { Dialog as D } from "radix-ui";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router";
import { useSyncThemeFromPreferences } from "@/app/providers/preferences";
import { AppHeader } from "@/components/layout/app-header";
import { AppSidebar, SidebarNav } from "@/components/layout/app-sidebar";
import { CommandPalette } from "@/components/layout/command-palette";
import { Logo } from "@/components/layout/logo";
import { ProfileMenu } from "@/components/layout/profile-menu";
import { TourProvider } from "@/components/layout/tour/tour";
import { SheetContent } from "@/components/ui/dialog";
import { PageLoader } from "@/components/layout/page";
import { useIsDesktop } from "@/hooks/use-media-query";
import { useLocalState } from "@/hooks/use-local-state";
import { RouteErrorBoundary } from "@/app/route-guards/error-boundary";

/** Authenticated application shell: header, sidebar (or drawer), main content. */
export function AppLayout() {
  const isDesktop = useIsDesktop();
  const [collapsed, setCollapsed] = useLocalState<boolean>(
    "cb-sidebar-collapsed",
    false,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const location = useLocation();
  useSyncThemeFromPreferences();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Move focus to the page heading after navigation so screen readers announce the new page.
  useEffect(() => {
    const h1 = document.querySelector<HTMLElement>("main h1");
    h1?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);
  const toggle = () => {
    if (isDesktop) setCollapsed(!collapsed);
    else setDrawerOpen(true);
  };
  const sidebarLabel = isDesktop
    ? collapsed
      ? "Expand sidebar"
      : "Collapse sidebar"
    : "Open navigation";

  return (
    <TourProvider onStart={closeDrawer}>
      <div className="min-h-screen bg-background">
        <a
          href="#main"
          className="sr-only z-(--z-toast) rounded-md bg-surface px-4 py-2 text-sm font-medium text-accent focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to main content
        </a>
        <AppHeader
          onToggleSidebar={toggle}
          sidebarLabel={sidebarLabel}
          onOpenSearch={() => {
            setSearchOpen(true);
          }}
        />
        <div className="flex">
          <AppSidebar collapsed={collapsed} />
          <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
            <RouteErrorBoundary resetKey={location.pathname}>
              <Suspense fallback={<PageLoader />}>
                <Outlet />
              </Suspense>
            </RouteErrorBoundary>
          </main>
        </div>

        {!isDesktop && (
          <D.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
            <SheetContent title="Navigation">
              <div className="flex h-(--header-height) shrink-0 items-center border-b border-border px-2.5">
                <Logo />
              </div>
              <SidebarNav
                collapsed={false}
                onNavigate={() => {
                  setDrawerOpen(false);
                }}
              />
              <div className="border-t border-border p-2">
                <ProfileMenu variant="footer" />
              </div>
            </SheetContent>
          </D.Root>
        )}
        <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} />
      </div>
    </TourProvider>
  );
}
