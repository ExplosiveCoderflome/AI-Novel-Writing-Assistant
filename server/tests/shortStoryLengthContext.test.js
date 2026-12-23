const test = require('node:test');
const assert = require('node:assert/strict');
const { shortStoryFullAuditPrompt, shortStoryPatchRepairPrompt } = require('../dist/prompting/prompts/shortStory/shortStory.prompts');
const { shortStorySegmentWritePrompt } = require('../dist/prompting/prompts/shortStory/shortStory.prompts');
const { runStructuredPrompt, setPromptRunnerStructuredInvokerForTests } = require('../dist/prompting/core/promptRunner');
const input = {
  originalIdea: '短篇故事', understanding: '确认事实', direction: {},
  plan: { targetWordCount: 3000, segments: [{ order: 1, targetWordCount: 1400 }, { order: 2, targetWordCount: 1600 }] },
  content: '甲'.repeat(350) + '\n\n' + '乙'.repeat(350),
};

test('full-story review receives measured prose length instead of asking the model to estimate it', () => {
  const messages = shortStoryFullAuditPrompt.render(input, {});
  const payload = JSON.parse(messages[1].content);
  assert.deepEqual(payload.wordCountAssessment, { actualWordCount: 700, targetWordCount: 3000 });
  assert.equal(payload.content, input.content);
});

test('only an oversized or undersized segment needs the single prose budget correction', async () => {
  for (const [firstLength, expectedCalls] of [[1600, 2], [200, 2], [700, 1]]) {
    let calls = 0;
    setPromptRunnerStructuredInvokerForTests(async () => ({ data: {
      content: '正文'.repeat((++calls === 1 ? firstLength : 700) / 2),
      continuitySummary: '角色已获得证据并前往现场继续核对。',
    }, repairUsed: false, repairAttempts: 0 }));
    try {
      const result = await runStructuredPrompt({ asset: { ...shortStorySegmentWritePrompt, slots: undefined },
        promptInput: { ...input, segment: { order: 1, targetWordCount: 700 } } });
      assert.equal(result.output.content.length, 700);
      assert.equal(calls, expectedCalls);
      assert.equal(result.meta.invocation.semanticRetryAttempts, expectedCalls - 1);
    } finally { setPromptRunnerStructuredInvokerForTests(); }
  }
});

test('exhausted length correction preserves usable prose but full review cannot accept its measured excess', async () => {
  let calls = 0;
  setPromptRunnerStructuredInvokerForTests(async () => {
    calls++;
    return { data: { content: '正文'.repeat(800), continuitySummary: '角色已获得证据并前往现场继续核对。' }, repairUsed: false, repairAttempts: 0 };
  });
  try {
    const result = await runStructuredPrompt({ asset: { ...shortStorySegmentWritePrompt, slots: undefined },
      promptInput: { ...input, segment: { order: 1, targetWordCount: 700 } } });
    assert.equal(calls, 2);
    assert.equal(result.output.content.length, 1600);
    const reviewed = shortStoryFullAuditPrompt.postValidate({ decision: 'accepted', summary: '故事完整可交付', issues: [] },
      { ...input, plan: { ...input.plan, targetWordCount: 700 }, content: result.output.content }, {});
    assert.equal(reviewed.decision, 'patchable');
    assert.match(reviewed.issues[0].description, /1600/);
    assert.match(reviewed.issues[0].description, /700/);
  } finally { setPromptRunnerStructuredInvokerForTests(); }
});

test('repair receives actual and planned segment lengths while retaining human-edit protection', () => {
  const segments = [{ order: 1, content: '甲'.repeat(350), humanEdited: true },
    { order: 2, content: '乙'.repeat(350), humanEdited: false }];
  const messages = shortStoryPatchRepairPrompt.render({ ...input, segments, audit: { decision: 'patchable', issues: [] } }, {});
  const payload = JSON.parse(messages[1].content);
  assert.deepEqual(payload.wordCountAssessment, { actualWordCount: 700, targetWordCount: 3000,
    segments: [{ order: 1, actualWordCount: 350, targetWordCount: 1400 }, { order: 2, actualWordCount: 350, targetWordCount: 1600 }] });
  assert.deepEqual(payload.segments, segments);
});

test('one repair correction receives every out-of-range segment instead of discovering them one at a time', () => {
  assert.throws(() => shortStoryPatchRepairPrompt.postValidate({ patches: [
    { segmentOrder: 1, content: '甲'.repeat(3000) }, { segmentOrder: 2, content: '乙'.repeat(3000) },
  ], residualQualityDebt: [] }, { ...input, segments: [{ order: 1, humanEdited: false }, { order: 2, humanEdited: false }] }, {}),
  error => /第1段/.test(error.message) && /第2段/.test(error.message));
});

test('confirmed revision scope failure reaches the bounded semantic correction with its concrete reason', async () => {
  const requests = [];
  setPromptRunnerStructuredInvokerForTests(async request => {
    requests.push(request);
    return {data: {patches: requests.length === 1 ? [] : [{segmentOrder: 2, content: '丙'.repeat(1600)}], residualQualityDebt: []}, repairUsed: false, repairAttempts: 0};
  });
  try {
    const result = await runStructuredPrompt({asset: shortStoryPatchRepairPrompt, promptInput: {
      ...input, requiredSegmentOrders: [2], segments: [{order: 1, content: '甲'.repeat(1400), humanEdited: true}, {order: 2, content: '乙'.repeat(1600), humanEdited: false}],
      audit: {decision: 'patchable', summary: '调整第二段', issues: []},
    }});
    assert.equal(result.output.patches[0].segmentOrder, 2);
    assert.equal(requests.length, 2);
    assert.match(requests[1].messages.at(-1).content, /完整覆盖已确认片段 2/);
    assert.throws(() => shortStoryPatchRepairPrompt.postValidateFailureRecovery({rawOutput: {patches: [], residualQualityDebt: []}, promptInput: {requiredSegmentOrders: [2]}}), /完整覆盖/);
  } finally { setPromptRunnerStructuredInvokerForTests(); }
});

test('an unchanged confirmed revision gets one semantic correction and cannot bypass it through recovery', async () => {
  const revisionInput = {...input, requiredSegmentOrders: [2], revisionInstruction: '结尾加一顿热乎晚饭',
    segments: [{order: 1, content: '甲'.repeat(1400), humanEdited: true}, {order: 2, content: '乙'.repeat(1600), humanEdited: false}],
    audit: {decision: 'patchable', summary: '温暖的结尾', issues: []}};
  const unchanged = {patches: [{segmentOrder: 2, content: '乙'.repeat(800) + ' \n' + '乙'.repeat(800)}], residualQualityDebt: []};
  assert.throws(() => shortStoryPatchRepairPrompt.postValidate(unchanged, revisionInput, {}), /未产生实际变化/);
  assert.throws(() => shortStoryPatchRepairPrompt.postValidateFailureRecovery({rawOutput: unchanged, promptInput: revisionInput}), /未产生实际变化/);
  assert.equal(JSON.parse(shortStoryPatchRepairPrompt.render(revisionInput, {})[1].content).revisionInstruction, '结尾加一顿热乎晚饭');
  const requests = [];
  setPromptRunnerStructuredInvokerForTests(async request => {
    requests.push(request);
    return {data: requests.length === 1 ? unchanged : {patches: [{segmentOrder: 2, content: '晚饭'.repeat(800)}], residualQualityDebt: []}, repairUsed: false, repairAttempts: 0};
  });
  try {
    const result = await runStructuredPrompt({asset: shortStoryPatchRepairPrompt, promptInput: revisionInput});
    assert.equal(requests.length, 2);
    assert.match(requests[1].messages.at(-1).content, /未产生实际变化/);
    assert.match(result.output.patches[0].content, /晚饭/);
  } finally { setPromptRunnerStructuredInvokerForTests(); }
  const automaticInput = {...revisionInput, requiredSegmentOrders: undefined, revisionInstruction: undefined, allowedSegmentOrders: [2]};
  assert.doesNotThrow(() => shortStoryPatchRepairPrompt.postValidate(unchanged, automaticInput, {}), 'automatic quality repair may leave prose unchanged');
  let attempts = 0;
  setPromptRunnerStructuredInvokerForTests(async () => {
    attempts++;
    return {data: unchanged, repairUsed: false, repairAttempts: 0};
  });
  try {
    await assert.rejects(runStructuredPrompt({asset: shortStoryPatchRepairPrompt, promptInput: revisionInput}), /未产生实际变化/);
    assert.equal(attempts, 2, 'unchanged output must stop after the single correction');
  } finally { setPromptRunnerStructuredInvokerForTests(); }
});

test('#530 English short stories count English words across assessment, writing, audit, and repair', async () => {
  const { countShortStoryWords } = require('@ai-novel/shared/types/writingLanguageDefaults');
  const { shortStoryLengthAssessment } = require('../dist/prompting/prompts/shortStory/shortStory.prompts');

  assert.equal(countShortStoryWords("Don't stop—she's running twenty-one 3.5 miles!", 'en'), 7);
  assert.equal(countShortStoryWords('word '.repeat(500), 'en'), 500);
  assert.equal(countShortStoryWords('word '.repeat(500), 'zh-CN'), 2000);

  const segAssessment = shortStoryLengthAssessment('alpha '.repeat(500), 500, 'en');
  assert.deepEqual(segAssessment, {
    actualWordCount: 500,
    targetWordCount: 500,
    minWordCount: 400,
    maxWordCount: 600,
    withinRange: true,
  });

  const englishSegment = 'story '.repeat(500).trim();
  const englishFull = [englishSegment, englishSegment, englishSegment].join('\n\n');
  const englishInput = {
    originalIdea: 'A night clerk receives tomorrow receipt',
    understanding: 'Tight suspense loop',
    direction: {},
    plan: {
      targetWordCount: 1500,
      segments: [
        { order: 1, targetWordCount: 500 },
        { order: 2, targetWordCount: 500 },
        { order: 3, targetWordCount: 500 },
      ],
    },
    content: englishFull,
  };

  // Writing segment: 500 English words (~3000 chars) passes on first attempt without semantic retry
  let writeCalls = 0;
  setPromptRunnerStructuredInvokerForTests(async () => {
    writeCalls++;
    return {
      data: {
        content: englishSegment,
        continuitySummary: 'The clerk verified the receipt timestamp and locked the back storeroom.',
      },
      repairUsed: false,
      repairAttempts: 0,
    };
  });
  try {
    const written = await runStructuredPrompt({
      asset: { ...shortStorySegmentWritePrompt, slots: undefined },
      promptInput: { ...englishInput, segment: { order: 1, targetWordCount: 500 } },
      options: { writingLanguage: 'en' },
    });
    assert.equal(writeCalls, 1);
    assert.equal(written.meta.invocation.semanticRetryAttempts, 0);
  } finally { setPromptRunnerStructuredInvokerForTests(); }

  // Full audit render & postValidate: 1500 English words accepted without measured_length
  const auditMessages = shortStoryFullAuditPrompt.render(englishInput, { writingLanguage: 'en' });
  const auditPayload = JSON.parse(auditMessages[1].content);
  assert.deepEqual(auditPayload.wordCountAssessment, { actualWordCount: 1500, targetWordCount: 1500 });
  assert.match(auditMessages[0].content, /English word count/i);

  const audited = shortStoryFullAuditPrompt.postValidate(
    { decision: 'accepted', summary: 'Complete and tight English short story.', issues: [] },
    englishInput,
    { writingLanguage: 'en' },
  );
  assert.equal(audited.decision, 'accepted');
  assert.equal(audited.issues.length, 0);

  // Too-short English draft (< 70%) is properly caught
  assert.throws(
    () => shortStoryFullAuditPrompt.postValidate(
      { decision: 'accepted', summary: 'Looks fine.', issues: [] },
      { ...englishInput, content: 'short '.repeat(800) },
      { writingLanguage: 'en' },
    ),
    /800 words/,
  );

  // Patch repair render & postValidate: 500 English words accepted without forcing compression to 400-600 chars
  const patchSegments = [
    { order: 1, content: englishSegment, humanEdited: false },
    { order: 2, content: englishSegment, humanEdited: false },
    { order: 3, content: englishSegment, humanEdited: false },
  ];
  const patchMessages = shortStoryPatchRepairPrompt.render(
    { ...englishInput, segments: patchSegments, audit: { decision: 'patchable', issues: [] } },
    { writingLanguage: 'en' },
  );
  const patchPayload = JSON.parse(patchMessages[1].content);
  assert.deepEqual(patchPayload.wordCountAssessment, {
    actualWordCount: 1500,
    targetWordCount: 1500,
    segments: [
      { order: 1, actualWordCount: 500, targetWordCount: 500 },
      { order: 2, actualWordCount: 500, targetWordCount: 500 },
      { order: 3, actualWordCount: 500, targetWordCount: 500 },
    ],
  });
  assert.doesNotThrow(() => shortStoryPatchRepairPrompt.postValidate(
    { patches: [{ segmentOrder: 1, content: 'revised '.repeat(500).trim() }], residualQualityDebt: [] },
    { ...englishInput, segments: patchSegments },
    { writingLanguage: 'en' },
  ));
  assert.throws(
    () => shortStoryPatchRepairPrompt.postValidate(
      { patches: [{ segmentOrder: 1, content: 'tiny '.repeat(120).trim() }], residualQualityDebt: [] },
      { ...englishInput, segments: patchSegments },
      { writingLanguage: 'en' },
    ),
    /Segment 1 measured 120 words/,
  );
});
