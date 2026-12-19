import { authorFeedback, createUiMessageError } from "../../i18n/index.ts";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useEffect, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "react-router-dom";
import type {DirectorVersion} from "@ai-novel/shared/types/director/version";
import {getNovelDirectorVersion, setNovelDirectorVersion} from "@/api/novel/directorVersion";
import {Button} from "@/components/ui/button";
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from "@/components/ui/dialog";

export default function DirectorVersionControl({novelId, version}: {novelId: string; version?: DirectorVersion}) {
  useUiTranslation("directorVersion");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<DirectorVersion | null>(null);
  const client = useQueryClient(), navigate = useNavigate();
  const query = useQuery({queryKey: ["novels", novelId, "director-version"], queryFn: () => getNovelDirectorVersion(novelId), enabled: Boolean(novelId), retry: false});
  const identity = query.data;
  useEffect(() => {
    if (version && identity && identity.version !== version) navigate(identity.sourceRoute, {replace: true});
  }, [version, identity, navigate]);
  const save = useMutation({mutationFn: () => {
    if (!identity || !selected) throw createUiMessageError(authorFeedback("loadDirector"));
    return setNovelDirectorVersion(novelId, selected, identity.epoch);
  }, onSuccess: async result => {
    await client.invalidateQueries();
    setOpen(false);
    navigate(result.sourceRoute);
  }});
  return <>
    <Button variant="ghost" size="sm" onClick={() => {setSelected(identity?.version ?? version ?? null); setOpen(true); save.reset(); void query.refetch();}}>
      {identity?.version || version ? uiI18n.t("directorVersionLabel", {ns: "directorVersion", value1: uiTextValue(((identity?.version ?? version)!.toUpperCase()), "template")}) : uiI18n.t("directorVersionFallback", {ns: "directorVersion"})}
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{uiI18n.t("bookDirectorVersionTitle", {ns: "directorVersion"})}</DialogTitle><DialogDescription>{uiI18n.t("bookDirectorVersionDescription", {ns: "directorVersion"})}</DialogDescription></DialogHeader>
        {identity ? <div className="space-y-4">
          <label className="block space-y-2 text-sm"><span>{uiI18n.t("directorVersionFallback", {ns: "directorVersion"})}</span><select aria-label={uiI18n.t("directorVersionFallback", {ns: "directorVersion"})} className="h-10 w-full rounded-md border border-input bg-background px-3" value={selected ?? identity.version} disabled={!identity.canSwitch || save.isPending} onChange={event => setSelected(event.target.value as DirectorVersion)}>
            {identity.availableVersions.map(value => <option key={value} value={value}>{value === "v2" ? uiI18n.t("directorV2NewDirector", {ns: "directorVersion"}) : uiI18n.t("directorV1OriginalDirector", {ns: "directorVersion"})}</option>)}
            {!identity.availableVersions.includes(identity.version) ? <option value={identity.version}>{uiI18n.t("directorV2Disabled", {ns: "directorVersion"})}</option> : null}
          </select></label>
          <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("versionIndependentTaskFlows", {ns: "directorVersion"})}</p>
          {identity.blockedReason ? <p role="status" className="text-sm text-muted-foreground">{identity.blockedReason}</p> : null}
          <Button disabled={!identity.canSwitch || save.isPending || !selected || selected === identity.version} onClick={() => save.mutate()}>{save.isPending ? uiI18n.t("savingEllipsis", {ns: "directorVersion"}) : uiI18n.t("saveAndOpenWorkspace", {ns: "directorVersion"})}</Button>
        </div> : <p className="text-sm text-muted-foreground">{query.isPending ? uiI18n.t("loadingDirectorSettings", {ns: "directorVersion"}) : uiI18n.t("directorSettingsLoadFailed", {ns: "directorVersion"})}</p>}
        {query.isError ? <Button variant="ghost" onClick={() => void query.refetch()}>{uiI18n.t("reloadButton", {ns: "directorVersion"})}</Button> : null}
        {save.isError ? <p role="alert" className="text-sm text-destructive">{save.error.message}</p> : null}
      </DialogContent>
    </Dialog>
  </>;
}
