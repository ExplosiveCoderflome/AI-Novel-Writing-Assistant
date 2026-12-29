import { saveNovelExport } from "@/lib/novelExport";
import { getOutlineNodeTitle } from "./presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Feather, FilePenLine, History, ListTree, MessageSquareText, Sparkles, Trash2 } from "lucide-react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import {
  deleteOutline, exportOutline, getOutline, getOutlineBookBinding,
  listOutlineRevisions, listPendingOutlineProposals, saveOutline, type OutlineProject,
} from "@/api/outlines";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useIsMobileViewport } from "@/components/layout/mobile/useIsMobileViewport";
import { featureFlags } from "@/config/featureFlags";
import { VolumeRhythm } from "./workspace/volumeRhythm/VolumeRhythm";
import { OutlineLocalReview, type LocalReviewDraft } from "./workspace/OutlineLocalReview";
import type { LocalTarget } from "./workspace/outlineReviewThread";
import { OutlineFeedbackPanel, shouldShowOutlineFeedbackPanel } from "./OutlineFeedbackPanel";
import { useAssistantAttachments } from "@/components/agentConversation/useAssistantAttachments";
import { OutlineConversation } from "./workspace/OutlineConversation";
import { AssistantSessionBar } from "@/components/agentConversation/AssistantSessionBar";
import { OutlineRevisionPanel } from "./OutlineRevisionPanel";
import { findOutlineNode, type OutlineNode } from "./outlineNodes";
import { OutlineDirectory } from "./workspace/OutlineDirectory";
import { OutlineNodeEditor } from "./workspace/OutlineNodeEditor";
import { IdeaStarter, isEmptyOutline, OutlineReading, PendingSuggestions } from "./workspace/OutlineReading";
import { OutlineReviewReading } from "./workspace/OutlineReviewReading";
import { useOutlineReviewTurn } from "./workspace/useOutlineReviewTurn";
import { useLLMStore } from "@/store/llmStore";
import "./outlineWorkspace.css";

type Pane = "directory" | "editor" | "assistant";
type Inspector = "suggestions" | "history" | "feedback";

export default function OutlineWorkspacePage() {
  useUiTranslation("outlines");
  const { id = "" } = useParams();
  return <OutlineWorkspace key={id} id={id} />;
}

function OutlineWorkspace({ id }: { id: string }) {
  useUiTranslation("outlines");
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const fromIdea = params.get("start") === "idea";
  const feedbackLink = hash === "#outline-feedback-panel";
  const requestedNode = params.get("nodeId");
  const bookmarkKey = `outline-character-discussion:${id}`;
  const [lastDiscussion] = useState(() => {
    try { return !requestedNode && !fromIdea && !feedbackLink ? window.localStorage.getItem(bookmarkKey) : null; }
    catch { return null; }
  });
  const [nodeId, setNodeId] = useState(requestedNode ?? (lastDiscussion === "story" ? null : lastDiscussion));
  function rememberDiscussion(node: string) {
    try { window.localStorage.setItem(bookmarkKey, node); } catch { /* Direct links and server history still work. */ }
  }
  const [pane, setPane] = useState<Pane>(feedbackLink ? "assistant" : "editor");
  const inspectorKey = `outline-inspector-open:${id}`;
  const [inspectorOpen, setInspectorOpen] = useState(() => {
    try { return feedbackLink || window.localStorage.getItem(inspectorKey) !== "false"; }
    catch { return true; }
  });
  const [inspector, setInspector] = useState<Inspector>(feedbackLink ? "feedback" : "suggestions");
  const [localEditorId, setLocalEditorId] = useState<string | null>(null);
  const [ready, setReady] = useState<{target: LocalTarget; proposalId?: string} | null>(null);
  const [editing, setEditing] = useState(false);
  const [receipt, setReceipt] = useState<number | null>(null);
  const reviewId = params.get("proposalId");
  const [request, setRequest] = useState("");
  const sessionStorageKey = `outline-conversation-session:${id}`;
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    if (typeof window === "undefined") return "default";
    try {
      return window.localStorage.getItem(sessionStorageKey)?.trim() || "default";
    } catch {
      return "default";
    }
  });
  function handleSelectSession(nextSessionId: string) {
    setActiveSessionId(nextSessionId);
    try {
      window.localStorage.setItem(sessionStorageKey, nextSessionId);
    } catch {
      // ignore storage errors
    }
  }
  const [localDrafts, setLocalDrafts] = useState<Record<string, LocalReviewDraft>>({});
  const [draft, setDraft] = useState<{ baseVersion: number; document: OutlineDocument } | null>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["outline", id], queryFn: () => getOutline(id) });
  const pending = useQuery({ queryKey: ["outline-pending", id], queryFn: () => listPendingOutlineProposals(id) });
  const revisionQuery = useQuery({ queryKey: ["outline-revisions", id], queryFn: () => listOutlineRevisions(id) });
  const bindingQuery = useQuery({ queryKey: ["outline-book-binding", id], queryFn: () => getOutlineBookBinding(id) });
  const isMobileViewport = useIsMobileViewport();
  const showFeedback = shouldShowOutlineFeedbackPanel({ flagEnabled: featureFlags.outlineFeedbackEnabled, bound: !!bindingQuery.data, isMobile: isMobileViewport });
  const activeInspector = inspector === "feedback" && !showFeedback ? "suggestions" : inspector;
  const version = query.data?.currentVersion ?? 0;
  const currentRevisionId = revisionQuery.data?.find(item => item.version === version)?.id;
  const document = draft?.document ?? query.data?.document;
  const hasUnsavedChanges = draft !== null;
  const hasConflict = !!draft && draft.baseVersion !== version;
  const nestedDecisions = useIsMutating({ mutationKey: ["outline-character-impact-decision", id] })
    + useIsMutating({ mutationKey: ["outline-revision-decision", id] })
    + useIsMutating({ mutationKey: ["outline-discussion-decision", id] });
  const refresh = async () => {
    await Promise.all(["outline", "outline-revisions", "outline-book-binding", "outline-pending", "outlines"].map(key =>
      client.invalidateQueries({ queryKey: key === "outlines" ? [key] : [key, id] })));
  };
  const save = useMutation({
    mutationFn: () => saveOutline(id, draft!.baseVersion, draft!.document),
    onSuccess: async result => {
      client.setQueryData<OutlineProject>(["outline", id], old => {
        if (!old || result.revision.version < old.currentVersion) return old;
        return { ...old, currentVersion: result.revision.version, document: result.document, title: result.document.story.title };
      });
      setDraft(null);
      await refresh();
    },
    onError: () => query.refetch().then(() => undefined),
  });
  const download = useMutation({
    mutationFn: async (format: "json" | "markdown") => {
      const value = await exportOutline(id, format);
      return saveNovelExport({
        blob: new Blob([typeof value === "string" ? value : JSON.stringify(value, null, 2)], { type: "text/plain;charset=utf-8" }),
        fileName: `${query.data?.title}.${format === "json" ? "json" : "md"}`,
      });
    },
  });
  const removeOutline = useMutation({
    mutationFn: () => deleteOutline(id),
    onSuccess: async () => {
      const title = query.data?.title ?? "";
      setDraft(null);
      setConfirmDeleteOpen(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["outlines"] }),
        client.invalidateQueries({ queryKey: ["outlines", "archived"] }),
      ]);
      toast.success(uiI18n.t("deleteOutlineSuccess", {
        ns: "outlines",
        title: uiTextValue(title, "template"),
      }));
      navigate("/outlines");
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("deleteOutlineFailed", { ns: "outlines" }));
    },
  });
  const writing = save.isPending || nestedDecisions > 0;
  const blockRevision = !!draft || writing;
  function setInspectorVisibility(open: boolean) {
    setInspectorOpen(open);
    try { window.localStorage.setItem(inspectorKey, String(open)); } catch { /* Keep the in-memory preference. */ }
  }
  function showInspector(tool: Inspector) {
    setInspector(tool);
    if (starter && tool === "suggestions") {
      setPane("editor");
      return;
    }
    setInspectorVisibility(true);
    setPane("assistant");
  }
  function closeInspector() {
    setInspectorVisibility(false);
    setPane("editor");
  }
  function toggleInspector(tool: Inspector) {
    // In the single-pane layout the author can be reading while the side-by-side preference stays open.
    const panel = inspectorRef.current;
    if (inspectorOpen && activeInspector === tool && panel && window.getComputedStyle(panel).display !== "none") closeInspector();
    else showInspector(tool);
  }
  function navigateContent(node: string | null, proposal?: string, returnToReview?: string) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (node) next.set("nodeId", node); else next.delete("nodeId");
      if (proposal) next.set("proposalId", proposal); else next.delete("proposalId");
      if (returnToReview) next.set("returnProposalId", returnToReview); else next.delete("returnProposalId");
      if (node) next.delete("start");
      return next;
    }, { replace: true });
    setNodeId(node);
    setPane("editor");
  }
  function selectNode(node: string) { setEditing(!!draft); navigateContent(node); }
  function openReview(proposalId: string, targetNodeId?: string) {
    setReady(null); setReceipt(null); setEditing(false); navigateContent(targetNodeId ?? nodeId, proposalId);
  }
  function showLocalResult(target: LocalTarget, proposalId?: string) {
    setReady(null);
    if (proposalId) openReview(proposalId, target.id);
    else { setEditing(false); navigateContent(target.id); setLocalEditorId(target.id); }
  }
  const turn = useOutlineReviewTurn(id, (proposalId, target) => {
    if (target && (target.id !== nodeId || draft)) setReady({target, proposalId});
    else if (target) showLocalResult(target, proposalId);
    else if (proposalId) openReview(proposalId);
    else showInspector("suggestions");
  });
  useEffect(() => { if (requestedNode) setNodeId(requestedNode); }, [requestedNode]);
  useEffect(() => { if (feedbackLink) showInspector("feedback"); }, [feedbackLink]);
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const protect = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [hasUnsavedChanges]);

  const selected = document && (nodeId && nodeId !== "story" ? findOutlineNode(document, nodeId) ?? (nodeId === lastDiscussion ? document.story : undefined) : document.story);
  const localTarget: LocalTarget | undefined = selected && "appearanceNodeIds" in selected ? {kind:"character", id:selected.nodeId}
    : selected && "chapterNodeIds" in selected ? {kind:"volume", id:selected.nodeId}
    : selected && "volumeNodeId" in selected ? {kind:"chapter", id:selected.nodeId} : undefined;
  const visiblePending = (pending.data ?? []).filter(p => {
    if (selected === document?.story) return !p.characterId && !p.chapterId && !p.volumeId;
    if (!selected) return false;
    const localOwner = p.characterId ?? p.chapterId ?? p.volumeId;
    return localOwner ? localOwner === selected.nodeId && (p.kind === "volume_beats" || p.baseVersion === version) : p.targetNodeIds?.includes(selected.nodeId);
  });
  const openingAttachments = useAssistantAttachments();
  const selectedProvider = useLLMStore((state) => state.provider.trim());
  const selectedModel = useLLMStore((state) => state.model.trim());
  const selectedModelSelection = selectedProvider && selectedModel
    ? { provider: selectedProvider, model: selectedModel }
    : undefined;
  const blank = !!document && isEmptyOutline(document);
  const starter = blank && !editing && !draft && !reviewId && selected === document?.story;
  const sideOpen = inspectorOpen && !(starter && activeInspector === "suggestions");

  function sendOpening(requestText: string, action?: "generate_initial") {
    const submitted = request;
    const sessionId = activeSessionId !== "default" ? activeSessionId : undefined;
    const attachmentExtras = openingAttachments.attachments.length > 0
      ? {
        attachments: openingAttachments.attachments,
        imageFallbackMode: openingAttachments.imageFallbackMode,
      }
      : {};
    turn.send({ requestText, action, baseVersion: version, sessionId, ...attachmentExtras, ...(selectedModelSelection ?? {}) }, {
      onSuccess: () => {
        setRequest(current => current === submitted ? "" : current);
        if (openingAttachments.attachments.length > 0) {
          openingAttachments.clearAttachments();
        }
        void client.invalidateQueries({ queryKey: ["assistant-sessions", "outline_workbench", id] });
      },
    });
  }

  function updateField(field: string, value: string | boolean) {
    const saved = query.data;
    if (!selected || !saved?.document || writing) return;
    const savedDocument = saved.document;
    const original = findOutlineNode(savedDocument, selected.nodeId);
    function edit<T extends OutlineNode>(node: T) {
      const next = { ...node, [field]: value };
      if (value === "" && (field === "beatKey" || original && !(field in original))) delete (next as Record<string, unknown>)[field];
      return next;
    }
    setDraft(previous => {
      const current = previous?.document ?? savedDocument;
      const baseVersion = previous?.baseVersion ?? saved.currentVersion;
      let next = current;
      if (selected.nodeId === current.story.nodeId) next = { ...current, story: edit(current.story) };
      else for (const key of ["volumes", "chapters", "characters", "payoffs", "facts"] as const) {
        if (current[key].some(item => item.nodeId === selected.nodeId)) {
          next = { ...current, [key]: current[key].map(item => item.nodeId === selected.nodeId ? edit(item) : item) };
          break;
        }
      }
      return baseVersion === saved.currentVersion && JSON.stringify(next) === JSON.stringify(savedDocument) ? null : { baseVersion, document: next };
    });
  }
  function guardLeave(event: MouseEvent<HTMLAnchorElement>) {
    if (draft && !event.ctrlKey && !event.metaKey && !window.confirm(uiI18n.t("currentLeavingWillDiscardUnsavedChangesLeaveAnyway", {ns: "outlines"}))) event.preventDefault();
  }
  if (!document) return query.isLoading ? <p role="status">{uiI18n.t("openingOutline", {ns: "outlines"})}</p> : <div role="alert" className="space-x-3">
    <span>{uiI18n.t("currentTheOutlineCouldNotBeLoaded", {ns: "outlines"})}</span><Button variant="secondary" onClick={() => void query.refetch()}>{uiI18n.t("retry", {ns: "outlines"})}</Button><Link to="/outlines">{uiI18n.t("currentBackToTheList", {ns: "outlines"})}</Link>
  </div>;

  const localExpanded = !!localTarget && localEditorId === localTarget.id;
  const conversation = <OutlineConversation projectId={id} version={version} document={query.data!.document!} starting={fromIdea}
    dirty={blockRevision || turn.busy} value={request} onChange={setRequest}
    activeSessionId={activeSessionId} onSelectSession={handleSelectSession}
    attachmentState={openingAttachments}
    onSent={(turnId, sessionId) => { rememberDiscussion("story"); turn.track(turnId, undefined, sessionId); }}
    onOpenResult={prop => openReview(prop)} />;
  const reviewLabel = localExpanded ? uiI18n.t("currentCollapseChanges", {ns: "outlines"}) : localTarget?.kind === "character" ? uiI18n.t("currentModifyCharacter", {ns:"outlines",title:getOutlineNodeTitle(selected)})
    : localTarget?.kind === "volume" ? uiI18n.t("currentAdjustThisVolume", {ns: "outlines"}) : uiI18n.t("currentAdjustThisChapter", {ns: "outlines"});
  const readingNotices = <>
    {params.get("returnProposalId") && <button className="outline-reading-link px-4" onClick={() => openReview(params.get("returnProposalId")!)}><ArrowLeft size={14} />{uiI18n.t("currentBackToThePreviousSuggestion", {ns: "outlines"})}</button>}
    {pending.isError && <button className="outline-reading-link" onClick={() => void pending.refetch()}>{uiI18n.t("currentReloadPendingSuggestions", {ns: "outlines"})}</button>}
    <PendingSuggestions document={document} proposals={visiblePending} version={version} onOpen={proposal => openReview(proposal, visiblePending.find(p => p.id === proposal)?.characterId ?? undefined)} />
  </>;
  return <div className="outline-workspace mx-auto max-w-[1800px]">
    <header className="outline-workspace-heading">
      <div className="min-w-0">
        <Link className="mb-1.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary" to="/outlines" onClick={guardLeave}><ArrowLeft size={13} />{uiI18n.t("currentMyOutlines", {ns: "outlines"})}</Link>
        <h1 className="truncate text-2xl font-semibold tracking-tight" title={query.data?.title}>{query.data?.title}</h1>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!starter && <Button variant={inspectorOpen && activeInspector === "suggestions" ? "secondary" : "ghost"} size="sm" aria-expanded={inspectorOpen && activeInspector === "suggestions" && (pane === "assistant" || !isMobileViewport)} onClick={() => toggleInspector("suggestions")}><Sparkles />{uiI18n.t("currentOutlineAssistant", {ns: "outlines"})}</Button>}
        <Button variant={inspectorOpen && activeInspector === "history" ? "secondary" : "ghost"} size="sm" onClick={() => toggleInspector("history")}><History />{uiI18n.t("currentRevisionHistory", {ns: "outlines"})}</Button>
        <select aria-label={uiI18n.t("currentExportTheSavedOutline", {ns: "outlines"})} className="outline-export" value="" disabled={download.isPending || blockRevision}
          onChange={event => download.mutate(event.target.value as "markdown" | "json")}>
          <option value="" disabled>{uiI18n.t("currentExportOutline", {ns: "outlines"})}</option><option value="markdown">{uiI18n.t("currentMarkdownDocument", {ns: "outlines"})}</option><option value="json">{uiI18n.t("currentJsonData", {ns: "outlines"})}</option>
        </select>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-destructive"
          disabled={writing || removeOutline.isPending}
          onClick={() => setConfirmDeleteOpen(true)}
        >
          <Trash2 size={14} aria-hidden="true" />
          {uiI18n.t("deleteOutlineAction", { ns: "outlines" })}
        </Button>
        {!isMobileViewport && (!bindingQuery.isSuccess || (!bindingQuery.data && (!currentRevisionId || blockRevision))
          ? <Button size="sm" disabled>{uiI18n.t("startBookFromOutline", {ns: "outlines"})}</Button>
          : <Button asChild size="sm"><Link onClick={guardLeave} to={bindingQuery.data ? bindingQuery.data.sourceRoute : `/outlines/${id}/open-book?revisionId=${encodeURIComponent(currentRevisionId!)}`}>
            {bindingQuery.data ? uiI18n.t("continueThisBook", {ns: "outlines"}) : uiI18n.t("startBookFromOutline", {ns: "outlines"})}</Link></Button>)}
      </div>
    </header>
    {download.isError && <p role="alert" className="text-sm text-destructive">{uiI18n.t("currentExportFailedChooseAFormatAgain", {ns: "outlines"})}</p>}
    {bindingQuery.data && <p className="text-xs text-muted-foreground"><UiText namespace="outlines" messageKey="currentUsesRevisionV" values={{title: (bindingQuery.data.title), revisionVersion: (bindingQuery.data.revisionVersion), value3: (bindingQuery.data.currentVersion !== bindingQuery.data.revisionVersion && (" " + uiI18n.t("currentChangesInRevisionVAreSavedOnlyIn", {ns: "outlines", currentVersion: uiTextValue((bindingQuery.data.currentVersion), "template")})))}} /></p>}
    {bindingQuery.isError && <p role="alert" className="text-sm text-destructive">{uiI18n.t("currentTheBookSetupInformationCouldNotBeLoaded", {ns: "outlines"})}<button className="underline" onClick={() => void bindingQuery.refetch()}>{uiI18n.t("reload", {ns: "outlines"})}</button></p>}

    <div className="outline-pane-switch" role="group" aria-label={uiI18n.t("currentWorkspaceView", {ns: "outlines"})}>
      <button type="button" data-target="directory" aria-pressed={pane === "directory"} onClick={() => setPane("directory")}><ListTree />{uiI18n.t("currentDirectory", {ns: "outlines"})}</button>
      <button type="button" aria-pressed={pane === "editor"} onClick={() => setPane("editor")}><FilePenLine />{starter ? uiI18n.t("currentStoryIdeas", {ns: "outlines"}) : uiI18n.t("currentOutlineContent", {ns: "outlines"})}</button>
      <button type="button" aria-pressed={pane === "assistant"} onClick={() => showInspector(starter && activeInspector === "suggestions" ? "history" : activeInspector)}>{starter ? <><History />{uiI18n.t("currentOutlineRecords", {ns: "outlines"})}</> : <><Sparkles />{uiI18n.t("currentDiscussionAndHistory", {ns: "outlines"})}</>}</button>
    </div>
    <WorkspaceColumns layoutId="outline" className="outline-workspace-grid" data-pane={pane} data-inspector-open={sideOpen} gap={0} minCenter={300}
      left={{ label: uiI18n.t("currentResizeTheOutlineDirectory", {ns: "outlines"}), initial: "var(--outline-directory-width)", min: 144 }}
      right={sideOpen ? { label: uiI18n.t("currentResizeDiscussionAndHistory", {ns: "outlines"}), initial: "var(--outline-inspector-width)", min: 260 } : undefined}>
      <OutlineDirectory document={document} selectedId={selected?.nodeId ?? ""} onSelect={selectNode} disabled={writing || hasConflict}
        onAdd={(next, newId) => {
          setDraft({ baseVersion: draft?.baseVersion ?? version, document: next });
          navigateContent(newId); setEditing(true);
        }} />
      <section aria-label={uiI18n.t("outlineContentEditor", {ns: "outlines"})} className="outline-editor">
        {turn.busy && <div className="outline-activity" role="status"><Sparkles size={16} /> {(" " + uiI18n.t("currentPreparingSuggestions", {ns: "outlines"}))}<button onClick={() => turn.target ? showLocalResult(turn.target) : showInspector("suggestions")}>{turn.target ? uiI18n.t("currentViewTheseChanges", {ns: "outlines"}) : uiI18n.t("currentViewTheFullBookDiscussion", {ns: "outlines"})}</button></div>}
        {ready && <div className="outline-activity" role="status"><UiText namespace="outlines" messageKey="currentReadyReply" values={{title:getOutlineNodeTitle(findOutlineNode(document,ready.target.id))}} /><button onClick={() => showLocalResult(ready.target, ready.proposalId)}>{ready.proposalId ? uiI18n.t("currentViewSuggestions", {ns: "outlines"}) : uiI18n.t("currentViewReply", {ns: "outlines"})}</button></div>}
        {turn.error && <p className="outline-activity" role="alert">{turn.error}<button onClick={turn.clearError}>{uiI18n.t("currentDismissNotice", {ns: "outlines"})}</button></p>}
        {receipt && <div className="outline-activity" role="status"><Check size={16} />{" "}<UiText namespace="outlines" messageKey="currentReceiptVersion" values={{version:receipt}} />{" "}<button onClick={() => showInspector("history")}>{uiI18n.t("currentViewRevisionHistory", {ns: "outlines"})}</button></div>}
        {reviewId ? <div key={reviewId} className="outline-reading-scroll"><OutlineReviewReading projectId={id} proposalId={reviewId} document={query.data!.document!} version={version}
          sessionId={activeSessionId}
          locked={blockRevision} busy={turn.busy} onReturn={ownerId => navigateContent(ownerId ?? nodeId)} onSelect={node => navigateContent(node, undefined, reviewId)}
          onRequest={(requestText, priorId, target, followUpSessionId) => {
            if (target && nodeId !== target.id) navigateContent(target.id, priorId);
            const resolvedSessionId = !target ? (followUpSessionId ?? activeSessionId) : undefined;
            if (!target && followUpSessionId && followUpSessionId !== activeSessionId) {
              handleSelectSession(followUpSessionId);
            }
            const normalizedSession = resolvedSessionId && resolvedSessionId !== "default" ? resolvedSessionId : undefined;
            turn.send({ requestText, priorId, target, baseVersion: version, sessionId: normalizedSession, ...(selectedModelSelection ?? {}) });
          }}
          onApplied={(appliedVersion, node) => { setReceipt(appliedVersion); setEditing(false); navigateContent(node ?? null); }} /></div>
        : !editing && selected ? <div className={starter ? "outline-reading-scroll outline-idea-page" : "outline-reading-scroll"} key={selected.nodeId}>
          {!localTarget && readingNotices}
          {starter ? <IdeaStarter projectId={id} sessionId={activeSessionId} value={request} onChange={setRequest} busy={turn.busy || blockRevision}
            sessionBar={(
              <div className="mb-3 border-b border-border/50 pb-2">
                <AssistantSessionBar
                  assistantKind="outline_workbench"
                  resourceId={id}
                  activeSessionId={activeSessionId}
                  onSelectSession={handleSelectSession}
                  onSessionsChanged={() => {
                    void client.invalidateQueries({ queryKey: ["agent-conversation", "outline-workbench", id] });
                  }}
                  compact
                />
              </div>
            )}
            onGenerate={() => sendOpening(request.trim() || "根据我们讨论的故事方向，生成第一版大纲。", "generate_initial")}
            onDiscuss={() => sendOpening(request.trim() ? `我想写这样的故事，请先问我一个问题，帮我想清楚方向。\n${request.trim()}`.slice(0,6000) : "我还没有具体的故事想法，请先问我一个问题，帮我找到方向。")}
            onEdit={() => setEditing(true)}>{conversation}</IdeaStarter>
            : <OutlineReading document={document} node={selected} version={version} onSelect={selectNode} onEdit={() => setEditing(true)}
              notices={localTarget && readingNotices}
              volumeRhythm={"chapterNodeIds" in selected && <VolumeRhythm projectId={id} version={version} onSelect={selectNode} volume={selected}
                chapters={document.chapters.filter(ch=>ch.volumeNodeId===selected.nodeId).sort((a,b)=>a.order-b.order)}
                disabled={blockRevision || turn.busy} onOpen={proposal=>openReview(proposal,selected.nodeId)}/>}
              reviewAction={localTarget && <Button type="button" size="sm" variant="secondary" className="outline-local-toggle"
                aria-expanded={localExpanded} aria-controls={localExpanded ? "outline-local-form" : undefined} title={reviewLabel}
                onClick={() => setLocalEditorId(localExpanded ? null : localTarget.id)}><Feather size={15} /><span>{reviewLabel}</span></Button>}
              renderLocalReview={localTarget && (passages => <OutlineLocalReview projectId={id} target={localTarget} title={getOutlineNodeTitle(selected)} version={version}
                expanded={localExpanded} disabled={blockRevision || turn.busy} draft={localDrafts[localTarget.id] ?? {text:""}}
                onExpand={() => setLocalEditorId(localTarget.id)} onChange={value => setLocalDrafts(prev => ({...prev,[localTarget.id]:value}))}
                onOpen={proposal => openReview(proposal, localTarget.id)} onSend={(requestText, priorId) => {
                  const submitted = localDrafts[localTarget.id];
                  turn.send({requestText, priorId, target:localTarget, baseVersion:version, ...(selectedModelSelection ?? {})}, {onSuccess: () => {
                    rememberDiscussion(localTarget.id);
                    setLocalDrafts(prev => prev[localTarget.id] === submitted ? {...prev,[localTarget.id]:{text:""}} : prev);
                  }});
                }}>{passages}</OutlineLocalReview>)} />}
          </div>
        : selected ? <OutlineNodeEditor key={selected.nodeId} document={document} node={selected} disabled={writing} onChange={updateField}
          onSelect={selectNode} /> : <div className="outline-editor-fields"><p>{uiI18n.t("currentThisItemDoesNotExistInThisRevision", {ns: "outlines"})}</p><Button variant="ghost" onClick={() => selectNode(document.story.nodeId)}>{uiI18n.t("currentViewTheStoryOutline", {ns: "outlines"})}</Button></div>}
        {(editing || draft) && <footer className="outline-save-bar">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              {!draft && <Check size={14} aria-hidden />}{draft ? uiI18n.t("currentUnsavedChangesBasedOnV", {ns: "outlines", baseVersion: uiTextValue((draft.baseVersion), "template")}) : uiI18n.t("currentSavedV", {ns: "outlines", version: uiTextValue((version), "template")})}</span>
            <div className="flex items-center gap-1">
            {!draft && <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>{uiI18n.t("currentBackToReading", {ns: "outlines"})}</Button>}
            {draft && !hasConflict && <Button size="sm" variant="ghost" disabled={writing} onClick={() => {
              if (window.confirm(uiI18n.t("currentDiscardAllUnsavedChangesToThisOutline", {ns: "outlines"}))) {
                setDraft(null);
                if (nodeId && query.data?.document && !findOutlineNode(query.data.document, nodeId)) setNodeId(null);
              }
            }}>{uiI18n.t("currentDiscardChanges", {ns: "outlines"})}</Button>}
            <Button size="sm" variant={draft ? "default" : "secondary"} disabled={!draft || hasConflict || writing} onClick={() => save.mutate()}>{save.isPending ? uiI18n.t("savingEllipsis", {ns: "outlines"}) : uiI18n.t("saveAsNewRevision", {ns: "outlines"})}</Button>
            </div>
          </div>
          {hasConflict && <p role="alert" className="mt-2 text-sm text-warning">{uiI18n.t("currentANewerRevisionIsAvailableCopyTheChanges", {ns: "outlines"})}<button className="underline" onClick={() => { if (window.confirm(uiI18n.t("currentLoadingTheLatestRevisionReplacesUnsavedChangesContinue", {ns: "outlines"}))) setDraft(null); }}>{uiI18n.t("currentLoadTheLatestRevision", {ns: "outlines"})}</button>。</p>}
          {save.isError && <p role="alert" className="mt-2 text-sm text-destructive">{save.error.message}</p>}
        </footer>}
      </section>

      {(!starter || sideOpen) && <aside ref={inspectorRef} aria-label={uiI18n.t("outlineSuggestionsAndHistory", {ns: "outlines"})} className="outline-inspector">
        <div className="outline-inspector-nav" role="group" aria-label={uiI18n.t("currentReviewTools", {ns: "outlines"})}>
          <button aria-pressed={activeInspector === "suggestions"} onClick={() => showInspector("suggestions")}><Sparkles />{uiI18n.t("currentFullBookDiscussion", {ns: "outlines"})}</button>
          <button aria-pressed={activeInspector === "history"} onClick={() => setInspector("history")}><History />{uiI18n.t("revisionHistory", {ns: "outlines"})}</button>
          {showFeedback && <button aria-pressed={activeInspector === "feedback"} onClick={() => setInspector("feedback")}><MessageSquareText />{uiI18n.t("chapterFeedback", {ns: "outlines"})}</button>}
          <button className="outline-close-inspector" aria-label={uiI18n.t("currentCollapseSidebar", {ns: "outlines"})} onClick={closeInspector}>{uiI18n.t("currentCollapse", {ns: "outlines"})}</button>
        </div>
        <div className="outline-inspector-body" data-conversation={activeInspector === "suggestions"}>
          {draft && <p role="status" className="mb-4 text-sm text-muted-foreground">{uiI18n.t("currentSaveManualChangesBeforeGeneratingSuggestionsOrUsing", {ns: "outlines"})}</p>}
          {!starter && <div hidden={activeInspector !== "suggestions"} className="outline-conversations">{conversation}</div>}
          {activeInspector === "history" && <OutlineRevisionPanel outlineId={id} currentVersion={version} document={document} restoreDisabled={blockRevision} onRestored={refresh} />}
          {showFeedback && <div hidden={activeInspector !== "feedback"}><OutlineFeedbackPanel outlineId={id} bound={!!bindingQuery.data} applyDisabled={blockRevision} document={document} /></div>}
        </div>
      </aside>}
    </WorkspaceColumns>
    <Dialog open={confirmDeleteOpen} onOpenChange={(open) => { if (!open && !removeOutline.isPending) setConfirmDeleteOpen(false); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {uiI18n.t("deleteOutlineDialogTitle", { ns: "outlines", title: uiTextValue(query.data?.title ?? "", "template") })}
          </DialogTitle>
          <DialogDescription>
            {uiI18n.t("deleteOutlineDialogDescription", { ns: "outlines" })}
          </DialogDescription>
        </DialogHeader>
        {bindingQuery.data ? (
          <p className="rounded-md bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {uiI18n.t("deleteOutlineBoundBookHint", { ns: "outlines" })}
          </p>
        ) : null}
        {hasUnsavedChanges ? (
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:text-amber-200">
            {uiI18n.t("deleteOutlineUnsavedHint", { ns: "outlines" })}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={removeOutline.isPending} onClick={() => setConfirmDeleteOpen(false)}>
            {uiI18n.t("cancelAction", { ns: "outlines" })}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={removeOutline.isPending}
            onClick={() => removeOutline.mutate()}
          >
            {removeOutline.isPending ? uiI18n.t("deletingOutline", { ns: "outlines" }) : uiI18n.t("confirmDeleteOutline", { ns: "outlines" })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
