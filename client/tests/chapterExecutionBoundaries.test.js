import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const base=new URL("../src/pages/novels/components/",import.meta.url);
const read=file=>fs.readFileSync(new URL(file,base),"utf8");

test("chapter execution keeps locale out of state and queue decisions and uses stable action identities",()=>{
  for(const file of ["domain/types.ts","domain/chapterState.ts"]){
    const source=read("chapterExecution/"+file);
    assert.doesNotMatch(source,/from ["'][^"']*(?:i18n|react)["']/);
  }
  const action=read("chapterExecution/components/ActionPanel.tsx");
  assert.doesNotMatch(action,/primaryAction\.label\s*[!=]==/);
  assert.match(action,/primaryAction\.kind !== "open_editor"/);
  assert.match(action,/primaryAction\.kind !== "audit"/);
  assert.match(action,/primaryAction\.kind !== "repair"/);
  const management=read("chapterExecution/components/ManagementTab.tsx");
  assert.match(management,/\[chapters,chapterUiI18n\.resolvedLanguage\]/);
  assert.match(management,/\[chapters, queueFilter\]/);
  for(const file of ["chapterExecution.shared.tsx","ChapterExecutionActionPanel.tsx","ChapterExecutionQueueCard.tsx","ChapterExecutionResultPanel.tsx","ChapterExecutionStatusFlow.tsx","ChapterRuntimePanels.tsx","ChapterManagementTab.tsx"]){
    assert.match(read(file),/from "\.\/chapterExecution"/);
    assert.ok(read(file).split("\n").length<5);
  }
});
