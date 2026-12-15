import { i18n, useTranslation } from "@/i18n";
import { AlertTriangle, ListChecks } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { HomeAttentionItem } from "../homeViewModel";
import { toneSurfaceClass, toneTextClass } from "./homeTone";

export function HomeAttentionQueue({ items, onReload }: { items: HomeAttentionItem[]; onReload: () => void }) {
  useTranslation("home");
  return (
    <Card className="home-attention-queue border-0 bg-muted/35 shadow-none">
      <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base tracking-normal"><ListChecks className="h-4 w-4 text-info" aria-hidden="true" />{i18n.t("reminders", {ns: "home"})}</CardTitle></CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start gap-3 py-3">
              <AlertTriangle className={cn("mt-0.5 h-4 w-4 shrink-0", toneTextClass(item.tone))} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="break-words text-sm font-medium">{item.title}</span>
                  <Badge variant="secondary" className={cn("border-0 text-xs font-normal", toneSurfaceClass(item.tone), toneTextClass(item.tone))}>
                    {item.categoryLabel}
                  </Badge>
                </div>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">{item.description}</p>
              </div>
              {item.to ? (
                <Button asChild size="sm" variant="outline">
                  <Link to={item.to} state={{ from: "home" }}>{item.actionLabel}</Link>
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={onReload}>{i18n.t("reloadEntry", {ns: "home"})}</Button>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
