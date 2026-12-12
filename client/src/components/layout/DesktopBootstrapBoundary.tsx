import { useEffect, useRef, useState, type ReactNode } from "react";
import { APP_RUNTIME } from "@/lib/constants";
import {
  notifyDesktopAppShellReady,
  notifyDesktopRendererReady,
  useDesktopBootstrap,
} from "@/lib/desktop";
import { preloadRouteForPath } from "@/router/preload";
import DesktopBootstrapShell from "./DesktopBootstrapShell";

interface DesktopBootstrapBoundaryProps {
  children: ReactNode;
}

const EXIT_FADE_MS = 200;

export default function DesktopBootstrapBoundary({ children }: DesktopBootstrapBoundaryProps) {
  const snapshot = useDesktopBootstrap();
  const didNotifyRendererReadyRef = useRef(false);
  const didNotifyAppShellReadyRef = useRef(false);
  const isDesktopRuntime = APP_RUNTIME === "desktop";
  const shouldHoldApp =
    isDesktopRuntime
    && (snapshot.state === "launching" || snapshot.state === "starting-server" || snapshot.state === "error");
  const isReady = snapshot.state === "ready";
  const [overlayMounted, setOverlayMounted] = useState(isDesktopRuntime && !isReady);

  useEffect(() => {
    if (!isDesktopRuntime || didNotifyRendererReadyRef.current) {
      return;
    }

    const hashPath = window.location.hash.replace(/^#/, "") || "/";
    preloadRouteForPath(hashPath);
    notifyDesktopRendererReady();
    didNotifyRendererReadyRef.current = true;
  }, [isDesktopRuntime]);

  useEffect(() => {
    if (!isDesktopRuntime || shouldHoldApp || didNotifyAppShellReadyRef.current) {
      return;
    }

    notifyDesktopAppShellReady();
    didNotifyAppShellReadyRef.current = true;
  }, [isDesktopRuntime, shouldHoldApp]);

  useEffect(() => {
    if (!isDesktopRuntime) {
      return;
    }
    if (!isReady) {
      setOverlayMounted(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setOverlayMounted(false);
    }, EXIT_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [isDesktopRuntime, isReady]);

  if (!isDesktopRuntime) {
    return <>{children}</>;
  }

  return (
    <>
      {!shouldHoldApp ? children : null}
      {(shouldHoldApp || overlayMounted) ? (
        <DesktopBootstrapShell
          snapshot={snapshot}
          overlay={!shouldHoldApp && snapshot.state !== "error"}
          fading={isReady}
        />
      ) : null}
    </>
  );
}
