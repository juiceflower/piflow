import { useCallback, useEffect, useState } from "react";

export type AppRoute =
  | "chat"
  | "context"
  | "trace"
  | "prompt"
  | "extensions"
  | "settings"
  | "models";

const VALID_ROUTES = new Set<AppRoute>([
  "chat",
  "context",
  "trace",
  "prompt",
  "extensions",
  "settings",
  "models",
]);

export function parseRouteFromLocation(pathname = window.location.pathname): AppRoute {
  const clean = pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "chat";
  if (clean === "plugins") return "extensions";
  if (VALID_ROUTES.has(clean as AppRoute)) {
    return clean as AppRoute;
  }
  return "chat";
}

export function useAppRouter(): {
  route: AppRoute;
  navigate: (next: AppRoute) => void;
} {
  const [route, setRoute] = useState<AppRoute>(() => parseRouteFromLocation());

  useEffect(() => {
    if (window.location.pathname === "/") {
      window.history.replaceState({}, "", `/chat${window.location.search}${window.location.hash}`);
    }

    const onPopState = () => {
      setRoute(parseRouteFromLocation());
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    const targetPath = `/${next}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, "", targetPath);
    }
    setRoute(next);
  }, []);

  return { route, navigate };
}
