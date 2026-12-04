import UiText from "@/components/i18n/LocalizedText";
import { dramaProjectLabel } from "../dramaDisplay";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  analyzeDramaSourceSupplement,
  type DramaProjectDetail,
  type DramaSourceSupplementGuidance,
} from "@/api/drama";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";

function safeJson<T>(input: string | null | undefined, fallback: T): T {
  if (!input) {
    return fallback;
  }
  try {
    return JSON.parse(input) as T;
  } catch {
    return fallback;
  }
}

function compactText(input: unknown): string {
  if (typeof input === "string") {
    return input;
  }
  if (input == null) {
    return "";
  }
  return JSON.stringify(input, null, 2);
}

function SourceQualityChecklist(props: {
  synopsisReady: boolean;
  beatCount: number;
  characterCount: number;
  factCount: number;
}) {
  const { t } = useUiTranslation("drama");
  const checks = [
    {
      key: "synopsis",
      ready: props.synopsisReady,
      detail: props.synopsisReady ? t("completion.sourceQuality.synopsisReady") : t("completion.sourceQuality.missingSynopsis"),
    },
    {
      key: "beats",
      ready: props.beatCount >= 8,
      detail: props.beatCount >= 8 ? t("completion.sourceQuality.beatCount", { count: props.beatCount }) : t("completion.sourceQuality.fewBeats", { count: props.beatCount }),
    },
    {
      key: "characters",
      ready: props.characterCount >= 2,
      detail: props.characterCount >= 2 ? t("completion.sourceQuality.characterCount", { count: props.characterCount }) : t("completion.sourceQuality.fewCharacters"),
    },
    {
      key: "facts",
      ready: props.factCount > 0,
      detail: props.factCount > 0 ? t("completion.sourceQuality.factCount", { count: props.factCount }) : t("completion.sourceQuality.missingFacts"),
    },
  ] as const;

  return (
    <Card className="rounded-lg">
      <CardHeader>
        <CardTitle className="text-lg">{uiI18n.t("sourceQualityHints", {ns: "drama"})}</CardTitle>
        <CardDescription>{uiI18n.t("sourceQualityHintsDescription", {ns: "drama"})}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2 sm:grid-cols-2">
        {checks.map((check) => (
          <div key={check.key} className="rounded-md border p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{t(`completion.sourceQuality.${check.key}`)}</span>
              <Badge variant={check.ready ? "default" : "secondary"}>{check.ready ? uiI18n.t("available", {ns: "drama"}) : uiI18n.t("needsSupplement", {ns: "drama"})}</Badge>
            </div>
            <div className="mt-1 text-muted-foreground">{check.detail}</div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function SourceSupplementPanel({ project }: { project: DramaProjectDetail }) {
  useUiTranslation("drama");
  const [userSupplement, setUserSupplement] = useState("");
  const [guidance, setGuidance] = useState<DramaSourceSupplementGuidance | null>(null);
  const mutation = useMutation({
    mutationFn: () => analyzeDramaSourceSupplement(project.id, {
      userSupplement: userSupplement.trim() || undefined,
    }),
    onSuccess: (response) => {
      if (response.data) {
        setGuidance(response.data);
        toast.success(<UiText namespace="drama" messageKey="completion.notice.sourceSuggestions" />);
      }
    },
  });

  return (
    <Card className="rounded-lg">
      <CardHeader className="gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <CardTitle className="text-lg">{uiI18n.t("sourceSupplementSuggestions", {ns: "drama"})}</CardTitle>
          <CardDescription>{uiI18n.t("sourceSupplementSuggestionsDescription", {ns: "drama"})}</CardDescription>
        </div>
        <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? uiI18n.t("analyzing", {ns: "drama"}) : uiI18n.t("generateSupplementSuggestions", {ns: "drama"})}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">{uiI18n.t("optionalNotes", {ns: "drama"})}</span>
          <textarea
            className="min-h-24 w-full rounded-md border bg-background px-3 py-2 text-sm"
            value={userSupplement}
            placeholder={uiI18n.t("optionalNotesPlaceholder", {ns: "drama"})}
            onChange={(event) => setUserSupplement(event.target.value)}
          />
        </label>
        {guidance ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={guidance.readiness === "ready" ? "default" : "secondary"}>
                {dramaProjectLabel("readiness", guidance.readiness)}
              </Badge>
              <Badge variant="outline">{dramaProjectLabel("sourceAction", guidance.nextAction)}</Badge>
            </div>
            <p className="text-sm leading-6 text-muted-foreground">{guidance.summary}</p>
            {guidance.missingItems.length > 0 ? (
              <div className="grid gap-2 md:grid-cols-2">
                {guidance.missingItems.map((item, index) => (
                  <div key={`${item.area}-${index}`} className="rounded-md border p-3 text-sm">
                    <div className="font-medium">{item.problem}</div>
                    <div className="mt-1 text-muted-foreground">{item.impact}</div>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="space-y-2">
              {guidance.questions.map((question, index) => (
                <div key={`${question.priority}-${index}`} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{dramaProjectLabel("priority", question.priority)}</Badge>
                    <span className="font-medium">{question.question}</span>
                  </div>
                  <div className="mt-1 text-muted-foreground">{question.guidance}</div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function DramaSourcePanel({ project }: { project: DramaProjectDetail }) {
  useUiTranslation("drama");
  const bundle = project.sourceBundle;
  const beats = safeJson<Array<Record<string, unknown>>>(bundle?.beats, []);
  const facts = safeJson<Array<{ text?: string; category?: string }>>(bundle?.hardFacts, []);
  const characters = project.characters ?? [];

  if (!bundle) {
    return (
      <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("noSourceMaterial", {ns: "drama"})}</div>
    );
  }

  return (
    <div className="space-y-4">
      <SourceQualityChecklist
        synopsisReady={Boolean(bundle.synopsis?.trim())}
        beatCount={beats.length}
        characterCount={characters.length}
        factCount={facts.length}
      />
      <SourceSupplementPanel project={project} />
      <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="text-lg">{uiI18n.t("storyMaterial", {ns: "drama"})}</CardTitle>
            <CardDescription>{uiI18n.t("storyMaterialDescription", {ns: "drama"})}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <section className="space-y-2">
              <h3 className="text-sm font-medium">{uiI18n.t("synopsis", {ns: "drama"})}</h3>
              <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{bundle.synopsis || uiI18n.t("noSynopsis", {ns: "drama"})}</p>
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">{uiI18n.t("settingPoints", {ns: "drama"})}</h3>
              <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{bundle.worldNotes || uiI18n.t("noSettingPoints", {ns: "drama"})}</p>
            </section>
          </CardContent>
        </Card>
        <div className="space-y-4">
          <Card className="rounded-lg">
            <CardHeader>
              <CardTitle className="text-lg">{uiI18n.t("sourceBeats", {ns: "drama"})}</CardTitle>
            </CardHeader>
            <CardContent className="max-h-[360px] space-y-2 overflow-auto">
              {beats.length > 0 ? beats.slice(0, 24).map((beat, index) => (
                <div key={index} className="rounded-md border p-3 text-sm">
                  <div className="font-medium">{compactText(beat.title || beat.summary || uiI18n.t("completion.sourceQuality.numberedBeat", { ns: "drama", order: index + 1 }))}</div>
                  <div className="mt-1 text-muted-foreground">{compactText(beat.summary || beat.description || beat)}</div>
                </div>
              )) : <div className="text-sm text-muted-foreground">{uiI18n.t("noSourceBeats", {ns: "drama"})}</div>}
            </CardContent>
          </Card>
          <Card className="rounded-lg">
            <CardHeader>
              <CardTitle className="text-lg">{uiI18n.t("hardFacts", {ns: "drama"})}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {facts.length > 0 ? facts.slice(0, 12).map((fact, index) => (
                <div key={index} className="rounded-md border px-3 py-2 text-sm">
                  {fact.text || compactText(fact)}
                </div>
              )) : <div className="text-sm text-muted-foreground">{uiI18n.t("noHardFacts", {ns: "drama"})}</div>}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
