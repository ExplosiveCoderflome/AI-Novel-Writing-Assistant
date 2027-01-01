import { useEffect, useState } from "react";
import { Plus, ShieldAlert, X } from "lucide-react";
import type { PersonalAuthorMemoryProfile } from "@ai-novel/shared/types/novel/authorPersonalization";
import { AssetLibrarySection } from "@/components/assetLibrary";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";

interface AuthorMemoryIdentityPanelProps {
  profile: PersonalAuthorMemoryProfile;
  isSaving: boolean;
  onSaveProfile: (patch: {
    writingIdentity?: string;
    personalRedLines?: string[];
  }) => void;
}

export function AuthorMemoryIdentityPanel({
  profile,
  isSaving,
  onSaveProfile,
}: AuthorMemoryIdentityPanelProps) {
  const { t } = useTranslation("settingsPages");
  const [writingIdentityDraft, setWritingIdentityDraft] = useState(profile.writingIdentity);
  const [identityDirty, setIdentityDirty] = useState(false);
  const [redLineInput, setRedLineInput] = useState("");

  useEffect(() => {
    if (!identityDirty) {
      setWritingIdentityDraft(profile.writingIdentity);
    }
  }, [profile.writingIdentity, identityDirty]);

  const handleSaveIdentity = () => {
    setIdentityDirty(false);
    onSaveProfile({ writingIdentity: writingIdentityDraft });
  };

  const handleAddRedLine = () => {
    const nextLine = redLineInput.trim();
    if (!nextLine) return;
    setRedLineInput("");
    onSaveProfile({
      personalRedLines: [...profile.personalRedLines, nextLine],
    });
  };

  const handleRemoveRedLine = (target: string) => {
    onSaveProfile({
      personalRedLines: profile.personalRedLines.filter((line) => line !== target),
    });
  };

  return (
    <AssetLibrarySection
      title={t("authorMemory.identitySectionTitle")}
      description={t("authorMemory.identitySectionDescription")}
    >
      <div className="space-y-6">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="author-writing-identity" className="text-xs font-medium text-foreground">
              {t("authorMemory.writingIdentityLabel")}
            </label>
            <span className="text-xs tabular-nums text-muted-foreground">
              {writingIdentityDraft.length} / 1200
            </span>
          </div>
          <textarea
            id="author-writing-identity"
            rows={5}
            maxLength={1200}
            value={writingIdentityDraft}
            placeholder={t("authorMemory.writingIdentityPlaceholder")}
            onChange={(event) => {
              setWritingIdentityDraft(event.target.value);
              setIdentityDirty(true);
            }}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-base leading-6 text-foreground sm:text-sm"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs leading-5 text-muted-foreground">{t("authorMemory.writingIdentityHint")}</p>
            <Button
              type="button"
              size="sm"
              disabled={!identityDirty || isSaving}
              onClick={handleSaveIdentity}
            >
              {t("authorMemory.saveIdentityAction")}
            </Button>
          </div>
        </div>

        <div className="space-y-3 border-t border-border/60 pt-5">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <ShieldAlert className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span>{t("authorMemory.redLinesLabel")}</span>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">{t("authorMemory.redLinesHint")}</p>
          </div>

          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              handleAddRedLine();
            }}
          >
            <input
              type="text"
              value={redLineInput}
              aria-label={t("authorMemory.redLinesLabel")}
              placeholder={t("authorMemory.redLinePlaceholder")}
              onChange={(event) => setRedLineInput(event.target.value)}
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-base text-foreground sm:text-sm"
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              className="h-9 gap-1.5"
              disabled={!redLineInput.trim() || isSaving}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t("authorMemory.addRedLineAction")}</span>
            </Button>
          </form>

          {profile.personalRedLines.length === 0 ? (
            <p className="rounded-md bg-muted/35 px-3 py-2.5 text-xs leading-5 text-muted-foreground">
              {t("authorMemory.emptyRedLinesHint")}
            </p>
          ) : (
            <ul className="divide-y divide-border/50 border-t border-border/50">
              {profile.personalRedLines.map((line) => (
                <li key={line} className="flex items-start justify-between gap-2 py-2.5 text-sm leading-6 text-foreground">
                  <span className="min-w-0 flex-1 break-words">{line}</span>
                  <button
                    type="button"
                    aria-label={t("authorMemory.removeRedLineAria", { line })}
                    className="mt-0.5 shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-destructive focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                    disabled={isSaving}
                    onClick={() => handleRemoveRedLine(line)}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </AssetLibrarySection>
  );
}
