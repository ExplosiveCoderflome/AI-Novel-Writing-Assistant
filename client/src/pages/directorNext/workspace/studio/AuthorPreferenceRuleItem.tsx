import { useState } from "react";
import { BookmarkPlus, Pencil, Plus, Trash2 } from "lucide-react";
import type {
  AuthorPreferenceException,
  ConfirmedAuthorPreferenceRule,
  ManagedAuthorPreferences,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useTranslation } from "@/i18n";

const FIELD_CLASS = "h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground";
const ACTION_CLASS = "h-7 gap-1 px-2 text-xs text-muted-foreground";

export interface AuthorPreferenceRuleActions {
  onCorrect: (ruleId: string, patch: { title: string; ruleStatement: string }) => Promise<unknown>;
  onSaveException: (ruleId: string, index: number | null, exception: AuthorPreferenceException) => Promise<unknown>;
  onRemoveException: (ruleId: string, index: number) => Promise<unknown>;
  onRevoke: (ruleId: string) => void;
  onPromoteToPersonal?: (ruleId: string) => Promise<unknown>;
}

interface AuthorPreferenceRuleItemProps extends AuthorPreferenceRuleActions {
  rule: ConfirmedAuthorPreferenceRule;
  characters: ManagedAuthorPreferences["characters"];
  isBusy: boolean;
  readOnly: boolean;
}

function ExceptionForm({
  initial,
  characters,
  isBusy,
  onSubmit,
  onCancel,
}: {
  initial?: AuthorPreferenceException;
  characters: ManagedAuthorPreferences["characters"];
  isBusy: boolean;
  onSubmit: (exception: AuthorPreferenceException) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("directorNext");
  const [characterId, setCharacterId] = useState(initial?.characterId ?? "");
  const [sceneTag, setSceneTag] = useState(initial?.sceneTag ?? "");
  const [chapterOrder, setChapterOrder] = useState(initial?.chapterOrder ? String(initial.chapterOrder) : "");
  const [note, setNote] = useState(initial?.note ?? "");
  const order = chapterOrder.trim() ? Number(chapterOrder) : null;
  const validOrder = order === null || (Number.isInteger(order) && order >= 1);
  const hasTarget = Boolean(characterId || sceneTag.trim() || order !== null);
  const canSave = !isBusy && hasTarget && validOrder && note.trim().length > 0;

  return (
    <form
      className="space-y-2 rounded-md bg-muted/35 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        onSubmit({
          characterId: characterId || null,
          sceneTag: sceneTag.trim() || null,
          chapterOrder: order,
          note: note.trim(),
        });
      }}
    >
      <div className="flex flex-wrap gap-2">
        <Select
          size="sm"
          value={characterId}
          aria-label={t("readerStudio.preferences.exceptionCharacter")}
          onValueChange={setCharacterId}
          className="w-40"
          options={[
            { value: "", label: t("readerStudio.preferences.anyCharacter") },
            ...characters.map((character) => ({ value: character.id, label: character.name })),
          ]}
        />
        <input
          type="text"
          value={sceneTag}
          aria-label={t("readerStudio.preferences.exceptionScene")}
          placeholder={t("readerStudio.preferences.exceptionScene")}
          onChange={(event) => setSceneTag(event.target.value)}
          className={`${FIELD_CLASS} min-w-44`}
        />
        <input
          type="number"
          min={1}
          value={chapterOrder}
          aria-label={t("readerStudio.preferences.exceptionChapter")}
          placeholder={t("readerStudio.preferences.exceptionChapter")}
          onChange={(event) => setChapterOrder(event.target.value)}
          className={`${FIELD_CLASS} w-32`}
        />
      </div>
      <input
        type="text"
        value={note}
        aria-label={t("readerStudio.preferences.exceptionNote")}
        placeholder={t("readerStudio.preferences.exceptionNote")}
        onChange={(event) => setNote(event.target.value)}
        className={`${FIELD_CLASS} w-full`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">{t("readerStudio.preferences.exceptionHelp")}</p>
        <div className="flex gap-1.5">
          <Button type="button" size="sm" variant="ghost" className={ACTION_CLASS} onClick={onCancel}>
            {t("readerStudio.preferences.cancelAction")}
          </Button>
          <Button type="submit" size="sm" className="h-7 px-2.5 text-xs" disabled={!canSave}>
            {t("readerStudio.preferences.saveException")}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function AuthorPreferenceRuleItem({
  rule,
  characters,
  isBusy,
  readOnly,
  onCorrect,
  onSaveException,
  onRemoveException,
  onRevoke,
  onPromoteToPersonal,
}: AuthorPreferenceRuleItemProps) {
  const { t } = useTranslation("directorNext");
  const [correction, setCorrection] = useState<{ title: string; ruleStatement: string } | null>(null);
  /** `null` adds a new exception; a number edits the one at that position. */
  const [exceptionEditor, setExceptionEditor] = useState<{ index: number | null } | null>(null);

  const characterName = (id: string) => (
    characters.find((item) => item.id === id)?.name ?? t("readerStudio.preferences.unknownCharacter")
  );
  const describeTarget = (target: Pick<AuthorPreferenceException, "characterId" | "sceneTag" | "chapterOrder">) => [
    target.characterId ? t("readerStudio.preferences.targetCharacter", { name: characterName(target.characterId) }) : "",
    target.sceneTag ? t("readerStudio.preferences.targetScene", { name: target.sceneTag }) : "",
    target.chapterOrder ? t("readerStudio.preferences.targetChapter", { order: target.chapterOrder }) : "",
  ].filter(Boolean).join(" · ");

  const scopeTarget = describeTarget({
    characterId: rule.scope === "character" ? rule.characterId : null,
    sceneTag: rule.scope === "scene" ? rule.sceneTag : null,
    chapterOrder: rule.scope === "once" ? rule.chapterOrder : null,
  });

  return (
    <div className="space-y-2 py-3.5" data-testid="author-preference-rule">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
              {t(`readerStudio.preferences.dimensions.${rule.dimension}`)}
            </span>
            <span className="rounded bg-primary/10 px-2 py-0.5 text-xs text-foreground">
              {t(`readerStudio.preferences.scopes.${rule.scope}`)}
            </span>
            {scopeTarget ? <span className="text-xs text-muted-foreground">{scopeTarget}</span> : null}
            <span className="text-sm font-medium text-foreground">{rule.title}</span>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">{rule.ruleStatement}</p>
        </div>
        {!readOnly ? (
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            {onPromoteToPersonal && rule.scope !== "author_long_term" ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className={ACTION_CLASS}
                disabled={isBusy}
                onClick={() => void onPromoteToPersonal(rule.id).catch(() => undefined)}
              >
                <BookmarkPlus aria-hidden="true" className="size-3.5" />
                <span>{t("readerStudio.preferences.promoteToPersonalAction")}</span>
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className={ACTION_CLASS}
              disabled={isBusy}
              onClick={() => setCorrection({ title: rule.title, ruleStatement: rule.ruleStatement })}
            >
              <Pencil aria-hidden="true" className="size-3.5" />
              <span>{t("readerStudio.preferences.correctAction")}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className={ACTION_CLASS}
              disabled={isBusy}
              onClick={() => setExceptionEditor({ index: null })}
            >
              <Plus aria-hidden="true" className="size-3.5" />
              <span>{t("readerStudio.preferences.addException")}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className={`${ACTION_CLASS} hover:text-destructive`}
              disabled={isBusy}
              onClick={() => onRevoke(rule.id)}
            >
              <Trash2 aria-hidden="true" className="size-3.5" />
              <span>{t("readerStudio.preferences.revokeAction")}</span>
            </Button>
          </div>
        ) : null}
      </div>

      {correction ? (
        <form
          className="space-y-2 rounded-md bg-muted/35 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void onCorrect(rule.id, correction).then(() => setCorrection(null), () => undefined);
          }}
        >
          <input
            type="text"
            value={correction.title}
            aria-label={t("readerStudio.preferences.titleLabel")}
            onChange={(event) => setCorrection({ ...correction, title: event.target.value })}
            className={`${FIELD_CLASS} w-full`}
          />
          <textarea
            rows={2}
            value={correction.ruleStatement}
            aria-label={t("readerStudio.preferences.ruleLabel")}
            onChange={(event) => setCorrection({ ...correction, ruleStatement: event.target.value })}
            className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground"
          />
          <div className="flex justify-end gap-1.5">
            <Button type="button" size="sm" variant="ghost" className={ACTION_CLASS} onClick={() => setCorrection(null)}>
              {t("readerStudio.preferences.cancelAction")}
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-7 px-2.5 text-xs"
              disabled={isBusy || !correction.title.trim() || !correction.ruleStatement.trim()}
            >
              {t("readerStudio.preferences.saveCorrection")}
            </Button>
          </div>
        </form>
      ) : null}

      {rule.exceptions.length > 0 ? (
        <ul className="space-y-1 border-l border-border/60 pl-3">
          {rule.exceptions.map((exception, index) => (
            <li key={index} className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="min-w-0">
                {t("readerStudio.preferences.exceptionLine", { target: describeTarget(exception), note: exception.note })}
              </span>
              {!readOnly ? (
                <span className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className={ACTION_CLASS}
                    disabled={isBusy}
                    onClick={() => setExceptionEditor({ index })}
                  >
                    {t("readerStudio.preferences.editException")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className={ACTION_CLASS}
                    disabled={isBusy}
                    onClick={() => {
                      setExceptionEditor(null);
                      void onRemoveException(rule.id, index).catch(() => undefined);
                    }}
                  >
                    {t("readerStudio.preferences.removeException")}
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {exceptionEditor ? (
        <ExceptionForm
          key={exceptionEditor.index ?? "new"}
          initial={exceptionEditor.index === null ? undefined : rule.exceptions[exceptionEditor.index]}
          characters={characters}
          isBusy={isBusy}
          onCancel={() => setExceptionEditor(null)}
          onSubmit={(exception) => {
            void onSaveException(rule.id, exceptionEditor.index, exception)
              .then(() => setExceptionEditor(null), () => undefined);
          }}
        />
      ) : null}
    </div>
  );
}
