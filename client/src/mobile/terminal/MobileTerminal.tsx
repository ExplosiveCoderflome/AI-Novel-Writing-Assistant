import { Link, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { MobileShelf } from "./MobileShelf";
import { MobileNovel } from "./MobileNovel";
import { MobileRecords, MobileNotifications } from "./MobileRecords";
import { resolveMobileTerminalRoute } from "./routePolicy";
import LanguageSelect from "@/components/i18n/LanguageSelect";
import { useTranslation } from "@/i18n";

export function MobileTerminal() {
  const { t } = useTranslation("navigation");
  const location = useLocation();
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  useEffect(() => {
    const markOnline = () => setOffline(false);
    const markOffline = () => setOffline(true);
    window.addEventListener("online", markOnline);
    window.addEventListener("offline", markOffline);
    return () => {
      window.removeEventListener("online", markOnline);
      window.removeEventListener("offline", markOffline);
    };
  }, []);
  const route = resolveMobileTerminalRoute(location.pathname);
  const active = route.kind === "novel" ? "shelf" : route.kind;
  const tabs = [
    { kind: "shelf", to: "/novels", label: t("mobileNovels") },
    { kind: "records", to: "/tasks", label: t("tasks") },
    { kind: "notifications", to: "/auto-director/follow-ups", label: t("mobileNotifications") },
  ];
  return <div className="min-h-dvh bg-background text-foreground">
    <header className="flex items-center justify-between gap-3 border-b px-4 py-4">
      <Link to="/novels" className="font-semibold">{t("mobileTitle")}</Link>
      <LanguageSelect compact />
    </header>
    {offline ? <div role="status" className="border-b bg-muted px-4 py-2 text-sm text-muted-foreground">{t("mobileOfflineNotice")}</div> : null}
    <main className="mobile-site-main mx-auto max-w-xl space-y-5 px-4 py-5 pb-28">
      {route.kind === "shelf"
        ? <MobileShelf />
        : route.kind === "records"
          ? <MobileRecords />
          : route.kind === "notifications"
            ? <MobileNotifications />
            : route.kind === "novel"
              ? <MobileNovel key={route.novelId} novelId={route.novelId} chapterId={route.chapterId} />
              : <section className="space-y-4">
                  <h1 className="text-xl font-semibold">{t("desktopRequired")}</h1>
                  <p className="text-sm text-muted-foreground">{t("desktopTools")}</p>
                  <Button asChild><Link to="/novels">{t("viewNovels")}</Link></Button>
                </section>}
    </main>
    <nav aria-label={t("mobileNavigation")} className="fixed inset-x-0 bottom-0 z-40 flex justify-around border-t bg-background px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {tabs.map(tab => <Link key={tab.kind} to={tab.to} aria-current={active === tab.kind ? "page" : undefined} className={`rounded-md px-4 py-2 text-sm ${active === tab.kind ? "bg-muted font-semibold text-primary" : "text-muted-foreground"}`}>{tab.label}</Link>)}
    </nav>
  </div>;
}
