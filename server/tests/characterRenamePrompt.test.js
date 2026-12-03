const test = require("node:test");
const assert = require("node:assert/strict");
const {characterProfileDialoguePrompt: prompt} = require("../dist/prompting/prompts/novel/character/characterProfileDialogue.prompt");

test("profile dialogue can propose a name under the ordinary-save guard and still enforces collision validation", () => {
  const input = {renameBlockedReason: "请使用修改姓名", otherNames: ["老张"], character: {name: "林默"}, storyInput: "夜班", requestText: "改名为林一", history: [], priorProposal: null};
  const result = {replyText: "请打开修改姓名，核对后确认。", changes: [{field: "name", value: "林一", reason: "保留原姓。"}]};
  assert.equal(prompt.postValidate(result, input), result);
  assert.throws(() => prompt.postValidate({...result, changes: [{field: "name", value: "老张", reason: "改名"}]}, input), /不同的姓名/);
  assert.throws(() => prompt.postValidate({...result, changes: [{field: "name", value: "", reason: "改名"}]}, input));
});
