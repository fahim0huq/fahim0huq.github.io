import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router";
import { Toaster } from "sonner";
import "@fontsource-variable/schibsted-grotesk";
import "./styles.css";
import { AdminApp, MissingApp } from "./components/admin-app";
import { AdminHome } from "./components/admin-home";
import { AuthProvider, Gate, ResetPage, useAuth, usePortal } from "./components/auth";
import { IssuesPage } from "./components/issues";
import { MembersPage } from "./components/members";
import { TesterApp, TesterHome } from "./components/tester";
import { startLive } from "./lib/backend";

const pick = <T extends string>(value: unknown, allowed: readonly T[]) =>
  allowed.find((x) => x === value);
const STATUS = ["open", "fixing", "closed"] as const;
const SEVERITY = ["low", "medium", "high"] as const;
const TABS = ["progress", "tasks", "testers", "issues", "settings"] as const;
interface Filters {
  status?: (typeof STATUS)[number];
  severity?: (typeof SEVERITY)[number];
}
function filters(s: Record<string, unknown>): Filters {
  const status = pick(s["status"], STATUS);
  const severity = pick(s["severity"], SEVERITY);
  return { ...(status ? { status } : {}), ...(severity ? { severity } : {}) };
}
function useTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · AppTester` : "AppTester";
  }, [title]);
}

const root = createRootRoute({
  component: () => (
    <AuthProvider>
      <Outlet />
      <Toaster position="bottom-center" duration={2500} />
    </AuthProvider>
  ),
  notFoundComponent: () => (
    <main className="access-page">
      <h1>Page not found</h1>
      <p>This page doesn't exist or has moved.</p>
      <Link to="/" className="btn btn-outline">
        Go to AppTester
      </Link>
    </main>
  ),
  errorComponent: () => (
    <main className="access-page">
      <h1>This page didn't load</h1>
      <p>Check your connection and try again.</p>
      <button type="button" className="btn btn-default" onClick={() => window.location.reload()}>
        Try again
      </button>
    </main>
  ),
});

const home = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: function Home() {
    const { member } = useAuth();
    useTitle("");
    return <Gate>{member?.role === "admin" ? <AdminHome /> : <TesterHome />}</Gate>;
  },
});
const today = createRoute({
  getParentRoute: () => root,
  path: "/today",
  component: function Today() {
    useTitle("Today");
    return (
      <Gate>
        <TesterHome />
      </Gate>
    );
  },
});
function MyApp({ appId }: { appId: string }) {
  const d = usePortal();
  const { member } = useAuth();
  const app = d.apps.find((x) => x.id === appId);
  const mine = d.app_testers.some((x) => x.app_id === appId && x.member_id === member?.id);
  useTitle(app?.name ?? "");
  return app && mine ? <TesterApp app={app} /> : <MissingApp />;
}
const todayApp = createRoute({
  getParentRoute: () => root,
  path: "/today/$appId",
  component: function TodayApp() {
    const { appId } = todayApp.useParams();
    return (
      <Gate>
        <MyApp appId={appId} />
      </Gate>
    );
  },
});
const appPage = createRoute({
  getParentRoute: () => root,
  path: "/apps/$appId",
  validateSearch: (s: Record<string, unknown>): Filters & { tab?: (typeof TABS)[number] } => {
    const tab = pick(s["tab"], TABS);
    return { ...(tab ? { tab } : {}), ...filters(s) };
  },
  component: () => (
    <Gate>
      <AppContent />
    </Gate>
  ),
});
function AppContent() {
  const { appId } = appPage.useParams();
  const { tab = "progress", status = "all", severity = "all" } = appPage.useSearch();
  const navigate = useNavigate({ from: "/apps/$appId" });
  const { member } = useAuth();
  const app = usePortal().apps.find((x) => x.id === appId);
  useTitle(app?.name ?? "");
  if (member?.role !== "admin") return <MyApp appId={appId} />;
  if (!app) return <MissingApp />;
  return (
    <AdminApp
      app={app}
      tab={tab}
      status={status}
      severity={severity}
      onTab={(next) => void navigate({ search: { tab: pick(next, TABS) }, replace: true })}
      onFilter={(s, v) =>
        void navigate({
          search: { tab: "issues", ...filters({ status: s, severity: v }) },
          replace: true,
        })
      }
    />
  );
}
const testers = createRoute({
  getParentRoute: () => root,
  path: "/testers",
  component: function Testers() {
    useTitle("Testers");
    return (
      <Gate adminOnly>
        <MembersPage />
      </Gate>
    );
  },
});
const issues = createRoute({
  getParentRoute: () => root,
  path: "/issues",
  validateSearch: filters,
  component: function Issues() {
    const { status = "all", severity = "all" } = issues.useSearch();
    const navigate = useNavigate({ from: "/issues" });
    useTitle("Issues");
    return (
      <Gate adminOnly>
        <IssuesPage
          status={status}
          severity={severity}
          onFilter={(s, v) =>
            void navigate({ search: filters({ status: s, severity: v }), replace: true })
          }
        />
      </Gate>
    );
  },
});

const reset = createRoute({
  getParentRoute: () => root,
  path: "/reset/$token",
  component: function Reset() {
    const { token } = reset.useParams();
    const navigate = useNavigate();
    useTitle("New password");
    return <ResetPage token={token} onDone={() => void navigate({ to: "/", replace: true })} />;
  },
});

const router = createRouter({
  routeTree: root.addChildren([home, today, todayApp, appPage, testers, issues, reset]),
  history: createHashHistory(),
  scrollRestoration: true,
});
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

startLive();
const element = document.getElementById("root");
if (element)
  createRoot(element).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
