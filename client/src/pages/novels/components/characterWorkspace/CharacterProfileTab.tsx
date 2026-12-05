import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import AiButton from "@/components/common/AiButton";
import SelectControl from "@/components/common/SelectControl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VISIBLE_PROFILE_FIELDS } from "./presentation/profileFields.ts";
import type { EditableCharacterFormProps } from "./characterWorkspace.types";

interface CharacterProfileTabProps extends EditableCharacterFormProps {
  onSyncTimeline: () => void;
  isSyncingTimeline: boolean;
  onSyncAllTimeline: () => void;
  isSyncingAllTimeline: boolean;
  onWorldCheck: () => void;
  isCheckingWorld: boolean;
}

export default function CharacterProfileTab(props: CharacterProfileTabProps) {
  useUiTranslation("novelCharacterWorkspace");
  const {
    characterForm,
    onCharacterFormChange,
    onSaveCharacter,
    isSavingCharacter,
    onSyncTimeline,
    isSyncingTimeline,
    onSyncAllTimeline,
    isSyncingAllTimeline,
    onWorldCheck,
    isCheckingWorld,
  } = props;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border/70 bg-muted/10 p-4">
        <div className="mb-3">
          <div className="text-sm font-medium">{uiI18n.t("basicProfile", {ns: "novelCharacterWorkspace"})}</div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("maintainTheCharacterSStableProfileForChapterWriting", {ns: "novelCharacterWorkspace"})}</div>
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          <Input
            placeholder={uiI18n.t("characterName", {ns: "novelCharacterWorkspace"})}
            value={characterForm.name}
            onChange={(event) => onCharacterFormChange("name", event.target.value)}
          />
          <Input
            placeholder={uiI18n.t("characterRole", {ns: "novelCharacterWorkspace"})}
            value={characterForm.role}
            onChange={(event) => onCharacterFormChange("role", event.target.value)}
          />
          <SelectControl
            className="w-full rounded-md border bg-background p-2 text-sm"
            value={characterForm.gender}
            onChange={(event) => onCharacterFormChange("gender", event.target.value)}
          >
            <option value="unknown">{uiI18n.t("genderUnknown", {ns: "novelCharacterWorkspace"})}</option>
            <option value="male">{uiI18n.t("genderMale", {ns: "novelCharacterWorkspace"})}</option>
            <option value="female">{uiI18n.t("genderFemale", {ns: "novelCharacterWorkspace"})}</option>
            <option value="other">{uiI18n.t("genderOther", {ns: "novelCharacterWorkspace"})}</option>
          </SelectControl>
        </div>
      </section>

      <section className="rounded-xl border border-border/70 bg-background p-4">
        <div className="mb-3 text-sm font-medium">{uiI18n.t("currentSituation", {ns: "novelCharacterWorkspace"})}</div>
        <div className="grid gap-2 md:grid-cols-2">
          <Input
            placeholder={uiI18n.t("currentStateEGRecoveringInSeclusion", {ns: "novelCharacterWorkspace"})}
            value={characterForm.currentState}
            onChange={(event) => onCharacterFormChange("currentState", event.target.value)}
          />
          <Input
            placeholder={uiI18n.t("currentGoalEGABreakthroughWithinThreeMonths", {ns: "novelCharacterWorkspace"})}
            value={characterForm.currentGoal}
            onChange={(event) => onCharacterFormChange("currentGoal", event.target.value)}
          />
        </div>
      </section>

      <section className="grid gap-3 xl:grid-cols-3">
        <TextAreaField
          label={uiI18n.t("personalityNotes", {ns: "novelCharacterWorkspace"})}
          value={characterForm.personality}
          onChange={(value) => onCharacterFormChange("personality", value)}
        />
        <TextAreaField
          label={uiI18n.t("backgroundNotes", {ns: "novelCharacterWorkspace"})}
          value={characterForm.background}
          onChange={(value) => onCharacterFormChange("background", value)}
        />
        <TextAreaField
          label={uiI18n.t("characterArcNotes", {ns: "novelCharacterWorkspace"})}
          value={characterForm.development}
          onChange={(value) => onCharacterFormChange("development", value)}
        />
      </section>

      <section className="rounded-xl border border-border/70 bg-background p-4">
        <div className="mb-3 text-sm font-medium">{uiI18n.t("quickAppearanceAndVoiceEdits", {ns: "novelCharacterWorkspace"})}</div>
        <div className="grid gap-2 md:grid-cols-2">
          {VISIBLE_PROFILE_FIELDS.map((field) => (
            <textarea
              key={field.key}
              className="min-h-[72px] w-full rounded-md border bg-background p-2 text-sm"
              placeholder={uiI18n.t("presentation.profilePlaceholder",{ns:"novelCharacterWorkspace",label:field.label,hint:field.placeholder})}
              value={characterForm[field.key]}
              onChange={(event) => onCharacterFormChange(field.key, event.target.value)}
            />
          ))}
        </div>
      </section>

      <div className="flex flex-wrap gap-2 rounded-xl border border-border/70 bg-muted/10 p-3">
        <Button size="sm" onClick={onSaveCharacter} disabled={isSavingCharacter}>
          {isSavingCharacter ? uiI18n.t("savingEllipsis", {ns: "novelCharacterWorkspace"}) : uiI18n.t("saveCharacterAsset", {ns: "novelCharacterWorkspace"})}
        </Button>
        <AiButton size="sm" variant="outline" onClick={onSyncTimeline} disabled={isSyncingTimeline}>
          {isSyncingTimeline ? uiI18n.t("syncing", {ns: "novelCharacterWorkspace"}) : uiI18n.t("syncCharacterTimeline", {ns: "novelCharacterWorkspace"})}
        </AiButton>
        <AiButton size="sm" variant="outline" onClick={onSyncAllTimeline} disabled={isSyncingAllTimeline}>
          {isSyncingAllTimeline ? uiI18n.t("syncing", {ns: "novelCharacterWorkspace"}) : uiI18n.t("syncAllCharacterTimelines", {ns: "novelCharacterWorkspace"})}
        </AiButton>
        <AiButton size="sm" variant="outline" onClick={onWorldCheck} disabled={isCheckingWorld}>
          {isCheckingWorld ? uiI18n.t("checking", {ns: "novelCharacterWorkspace"}) : uiI18n.t("checkWorldConsistency", {ns: "novelCharacterWorkspace"})}
        </AiButton>
      </div>
    </div>
  );
}

function TextAreaField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  useUiTranslation("novelCharacterWorkspace");
  return (
    <label className="block rounded-xl border border-border/70 bg-background p-3">
      <span className="text-sm font-medium">{props.label}</span>
      <textarea
        className="mt-2 min-h-[116px] w-full rounded-md border bg-background p-2 text-sm"
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </label>
  );
}
