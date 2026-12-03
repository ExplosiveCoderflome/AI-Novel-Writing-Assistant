const test = require('node:test');
const assert = require('node:assert/strict');
const {createCharacterNameIndex, characterAliases, characterNameAtChapter} = require('@ai-novel/shared/characters');
const {resolveChapterResourceCharacterIds} = require('../dist/services/novel/runtime/context/chapterParticipantSelection');
const {exactCharacter} = require('../dist/modules/production/infrastructure/storyState/persistence/ownership');
const {resolveChapterPlanParticipants} = require('../dist/services/planner/plannerParticipantResolution');
const {buildParticipants} = require('../dist/prompting/prompts/novel/chapterLayeredContextCharacters');

const renamed = {id: 'lead', name: '林一', aliasesJson: '["林默"]', role: '主角', currentGoal: null, currentState: null};

test('current names, former names and explicit IDs resolve to the same identity', () => {
  const index = createCharacterNameIndex([renamed]);
  assert.equal(index.get('林默')?.id, 'lead');
  assert.equal(index.get(' 林 一 ')?.id, 'lead');
  assert.equal(index.resolve({id: 'lead', name: '林默'}).character?.id, 'lead');
  assert.equal(index.resolve({id: 'another', name: '林默'}).character, undefined);
  assert.equal(exactCharacter([renamed], {id: 'lead', name: '林默'}), 'lead');
  assert.equal(exactCharacter([renamed], {id: 'lead', name: '陌生人'}), null);
});

test('ambiguous names never select the first character or overwrite an identity', () => {
  const characters = [renamed, {id: 'other', name: '林默'}];
  const index = createCharacterNameIndex(characters);
  assert.equal(index.get('林默'), undefined);
  assert.equal(index.resolve({name: '林默'}).ambiguous, true);
  assert.equal(index.resolve({id: 'lead', name: '林默'}).character?.id, 'lead');
  assert.throws(() => exactCharacter(characters, {name: '林默'}), /Ambiguous/);
  assert.equal(index.get('林'), undefined);
});

test('legacy rows and absent aliases remain usable', () => {
  assert.equal(createCharacterNameIndex([{id: 'old', name: '旧角色'}]).get('旧角色')?.id, 'old');
  assert.deepEqual(characterAliases({aliasesJson: 'invalid'}), []);
  assert.deepEqual(characterAliases({aliasesJson: '[1," 林默 ","林默"]'}), ['林默']);
});

test('old participant references retain resources and writer context after a rename', () => {
  assert.deepEqual(resolveChapterResourceCharacterIds({plan: {participantsJson: '["林默"]'}, characters: [renamed]}), ['lead']);
  assert.deepEqual(resolveChapterPlanParticipants({outputParticipants: ['林默'], characters: [renamed], chapterOrder: 5}), ['林一']);
  const roster = [renamed, {id: 'other', name: '其他人'}].map(character => ({...character,
    aliases: characterAliases(character)}));
  assert.deepEqual(buildParticipants({characterRoster: roster, plan: {participants: ['林默']}, openConflicts: []}).map(c => c.id), ['lead']);
});

test('chapter-bound names support replay, repeated renames and exact effective boundaries', () => {
  const changes = [
    {before: '林默', after: '林一', effectiveFromChapterOrder: 5, revision: 1},
    {before: '林一', after: '林青', effectiveFromChapterOrder: 9, revision: 2},
  ];
  assert.equal(characterNameAtChapter('林青', 4, changes), '林默');
  assert.equal(characterNameAtChapter('林青', 5, changes), '林一');
  assert.equal(characterNameAtChapter('林青', 9, changes), '林青');
  assert.equal(characterNameAtChapter('林青', 1, []), '林青');
});
