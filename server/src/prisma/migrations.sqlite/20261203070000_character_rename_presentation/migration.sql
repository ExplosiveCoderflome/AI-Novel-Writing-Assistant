-- Display metadata is optional; saved author text and diagnostics remain unchanged.
ALTER TABLE "CharacterRenameOperation" ADD COLUMN "warningUiMessagesJson" TEXT;
ALTER TABLE "CharacterRenameOperation" ADD COLUMN "errorUiMessageJson" TEXT;
ALTER TABLE "CharacterRenameItem" ADD COLUMN "titleUiMessageJson" TEXT;
ALTER TABLE "CharacterRenameItem" ADD COLUMN "errorUiMessageJson" TEXT;
