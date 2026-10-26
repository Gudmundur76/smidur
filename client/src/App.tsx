import WhopApp from "./pages/WhopApp";
import WhopThanks from "./pages/WhopThanks";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { useEffect } from "react";
import { Route, Switch, useLocation } from "wouter";
import { useAuth } from "./_core/hooks/useAuth";
import { takeReturnPath } from "./lib/returnPath";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { LangProvider } from "./lib/i18n";
import Home from "./pages/Home";
import PlayableAds from "./pages/PlayableAds";
import ProjectPreview from "./pages/ProjectPreview";
import Builder from "./pages/Builder";
import Workspace from "./pages/Workspace";
import PublishedPreview from "./pages/PublishedPreview";
import TelegramPlay from "./pages/TelegramPlay";
import TelegramStudio from "./pages/TelegramStudio";
import TelegramLaunch from "./pages/TelegramLaunch";
import Credits from "./pages/Credits";
import Connections from "./pages/Connections";
import OAuthConnect from "./pages/OAuthConnect";
import Payments from "./pages/Payments";
import Economics from "./pages/Economics";
import MarketingStudio from "./pages/MarketingStudio";
import Insights from "./pages/Insights";
import TenantApp from "./whiteLabel/TenantApp";
import WhiteLabelAdmin from "./pages/WhiteLabelAdmin";
import { detectTenantMode } from "./whiteLabel/tenantEnv";

// OAuth always returns to "/"; continue to the page the visitor was heading to.
function ReturnAfterLogin() {
  const { isAuthenticated } = useAuth();
  const [, setLocation] = useLocation();
  useEffect(() => {
    if (!isAuthenticated) return;
    const path = takeReturnPath();
    // White-label paths are a separate app shell; load them fresh.
    if (path?.startsWith("/w/") && !window.location.pathname.startsWith("/w/")) window.location.replace(path);
    else if (path) setLocation(path);
  }, [isAuthenticated, setLocation]);
  return null;
}

function LegacyHomeRedirect() {
  const [, setLocation] = useLocation();
  useEffect(() => {
    setLocation(`/stofa${window.location.search}${window.location.hash}`);
  }, [setLocation]);
  return null;
}

function Router() {
  // make sure to consider if you need authentication for certain routes
  return (
    <Switch>
      <Route path={"/"} component={LegacyHomeRedirect} />
      <Route path={"/stofa"} component={Home} />
      <Route path={"/ads"} component={PlayableAds} />
      <Route path={"/projects/:id"} component={Workspace} />
      <Route path={"/projects/:id/smidja"} component={Builder} />
      <Route path={"/projects/:id/preview"} component={ProjectPreview} />
      <Route path={"/projects/:id/markadsefni"} component={MarketingStudio} />
      <Route path={"/projects/:id/innsyn"} component={Insights} />
      <Route path={"/share/:slug"} component={PublishedPreview} />
      <Route path={"/experiences/:experienceId"} component={WhopApp} />
      <Route path={"/dashboard/:companyId"} component={WhopApp} />
      <Route path={"/discover"} component={WhopApp} />
      <Route path={"/whop/thanks"} component={WhopThanks} />
      <Route path={"/tg/launch"} component={TelegramLaunch} />
      <Route path={"/tg/studio"} component={TelegramStudio} />
      <Route path={"/tg/:slug"} component={TelegramPlay} />
      <Route path={"/inneign"} component={Credits} />
      <Route path={"/tengingar"} component={Connections} />
      <Route path={"/oauth/connect"} component={OAuthConnect} />
      <Route path={"/greidslur"} component={Payments} />
      <Route path={"/white-label"} component={WhiteLabelAdmin} />
      <Route path={"/kostnadur"} component={Economics} />
      <Route path={"/404"} component={NotFound} />
      {/* Final fallback route */}
      <Route component={NotFound} />
    </Switch>
  );
}

// NOTE: About Theme
// - First choose a default theme according to your design style (dark or light bg), than change color palette in index.css
//   to keep consistent foreground/background color across components
// - If you want to make theme switchable, pass `switchable` ThemeProvider and use `useTheme` hook

function App() {
  // Phase 84: partner domains and amplify.is/w/<slug> render the white-label builder instead.
  const tenantMode = detectTenantMode();
  if (tenantMode) {
    return (
      <ErrorBoundary>
        <TooltipProvider>
          <Toaster />
          <ReturnAfterLogin />
          <TenantApp mode={tenantMode} />
        </TooltipProvider>
      </ErrorBoundary>
    );
  }
  return (
    <ErrorBoundary>
      <LangProvider>
        <ThemeProvider
          defaultTheme="dark"
          // switchable
        >
          <TooltipProvider>
            <Toaster />
            <ReturnAfterLogin />
            <Router />
          </TooltipProvider>
        </ThemeProvider>
      </LangProvider>
    </ErrorBoundary>
  );
}

export default App;
