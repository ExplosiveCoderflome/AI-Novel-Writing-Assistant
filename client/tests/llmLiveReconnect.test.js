import { authorFeedback, createUiMessageError } from '../src/i18n/index.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript-legacy';
import {isTerminalLlmLivePhase, updateLlmLiveSession} from '../src/lib/llmLive/sessionState.ts';

const settle = () => new Promise(resolve => setImmediate(resolve));
const session = (interactionId, phase = 'streaming', preview = '') => ({
  context: { interactionId, label: '正文', mode: 'text' },
  seq: 1, phase, preview, reasoning: '', totalChars: preview.length,
  totalReasoningChars: 0, startedAt: '2026-10-05T00:00:00Z', updatedAt: '2026-10-05T00:00:01Z',
});
const snapshot = (preview, seq = 1) => ({ type: 'snapshot', sessions: [{
  ...session('call-1', 'streaming', preview), seq,
}] });

function harness(initialFetchMode = 'stream') {
  let now = 0;
  let nextTimer = 0;
  const timers = new Map();
  const setTimer = (callback, delay) => { const id = ++nextTimer; timers.set(id, { callback, at: now + delay }); return id; };
  const clearTimer = id => timers.delete(id);
  const tick = ms => {
    const end = now + ms;
    while (true) {
      const pending = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!pending) break;
      now = pending[1].at;
      timers.delete(pending[0]);
      pending[1].callback();
    }
    now = end;
  };
  const windowTarget = new EventTarget();
  windowTarget.setTimeout = setTimer;
  windowTarget.clearTimeout = clearTimer;
  const documentTarget = new EventTarget();
  documentTarget.visibilityState = 'visible';
  const requests = [];
  const states = [];
  const effects = [];
  let fetchMode = initialFetchMode;
  const fetchStream = async (url, { signal }) => {
    const request = { url, signal, cancelled: false };
    requests.push(request);
    if (fetchMode === 'pending') return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    if (fetchMode === 'late-response') return new Promise(resolve => {
      signal.addEventListener('abort', () => resolve({ ok: true, body: new ReadableStream() }), { once: true });
    });
    const body = new ReadableStream({
      start(controller) {
        request.send = (frame, lineEnding = '\n') => controller.enqueue(new TextEncoder().encode(
          `event: llm_live${lineEnding}data: ${JSON.stringify(frame)}${lineEnding}${lineEnding}`,
        ));
        request.end = () => controller.close();
        request.fail = () => controller.error(new Error('network lost'));
      },
      cancel() { request.cancelled = true; },
    });
    signal.addEventListener('abort', () => { request.cancelled = true; }, { once: true });
    return { ok: true, body };
  };
  const modules = new Map();
  const load = relative => {
    if (modules.has(relative)) return modules.get(relative);
    const sourcePath = fileURLToPath(new URL(`../src/${relative}.ts`, import.meta.url));
    const source = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: sourcePath,
    }).outputText;
    const exports = {};
    const imports = {
      '../../i18n/index.ts': { authorFeedback, createUiMessageError },
      react: {
        useEffect: fn => effects.push(fn), useMemo: fn => fn(), useRef: value => ({ current: value }),
        useState: value => {
          const index = states.push(value) - 1;
          return [value, update => { states[index] = typeof update === 'function' ? update(states[index]) : update; }];
        },
      },
      '@/lib/constants': { API_BASE_URL: '/api' },
      '@/lib/storage/llmLiveCache': {
        llmLiveCacheKey: taskId => `scope:${taskId || 'global'}`, loadLlmLiveCache: async () => [],
        clearLlmLiveCache: async () => {}, saveLlmLiveCache: async () => {},
        getLlmLiveCachePolicy: () => ({ enabled: true, maxReasoningChars: 64000, maxPromptChars: 64000, maxAttempts: 50 }),
        setLlmLiveCachePolicy: patch => ({ enabled: patch.enabled ?? true, maxReasoningChars: 64000, maxPromptChars: 64000, maxAttempts: 50 }),
      },
    };
    vm.runInThisContext(`(function(require,exports,fetch,window,document,setTimeout,clearTimeout){${source}\n})`, { filename: sourcePath })(
      id => {
        if (id in imports) return imports[id];
        if (id === '@/lib/llmLive') return {...load('lib/llmLive/stream'),isTerminalLlmLivePhase,updateLlmLiveSession};
        if (id.startsWith('@/lib/llmLive/')) return load(id.slice(2));
        throw new Error(`Unexpected dependency: ${id}`);
      }, exports, fetchStream, windowTarget, documentTarget, setTimer, clearTimer,
    );
    modules.set(relative, exports);
    return exports;
  };
  const hook = load('hooks/useLlmLiveFeed');
  hook.useLlmLiveFeed({ taskId: 'task-1', enabled: true });
  const dispose = effects[0]();
  return {
    requests, states, tick, windowTarget, documentTarget, dispose, timers,
    setFetchMode: mode => { fetchMode = mode; },
  };
}

test('a silently stalled live stream reconnects and restores the latest snapshot', async t => {
  const h = harness(); t.after(h.dispose);
  await settle(); h.requests[0].send(snapshot('旧片段'));
  await settle(); h.tick(80);
  assert.equal(h.states[0]['call-1'].preview, '旧片段');
  h.tick(45_000); await settle(); h.tick(2_000); await settle();
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[0].signal.aborted, true);
  h.requests[1].send(snapshot('包含断线期间的完整片段', 3));
  await settle(); h.tick(80);
  assert.equal(h.states[0]['call-1'].preview, '包含断线期间的完整片段');
  assert.equal(h.requests[1].url, '/api/llm-live/stream?taskId=task-1');
});

test('service EOF and network errors both retry without user actions', async t => {
  for (const end of ['end', 'fail']) {
    const h = harness(); t.after(h.dispose);
    await settle(); h.requests[0][end]();
    await settle(); h.tick(2_000); await settle();
    assert.equal(h.requests.length, 2);
    h.dispose();
  }
});

test('returning online interrupts reconnect delay without parallel subscriptions', async t => {
  const h = harness(); t.after(h.dispose);
  await settle(); h.requests[0].fail(); await settle();
  h.windowTarget.dispatchEvent(new Event('online'));
  h.windowTarget.dispatchEvent(new Event('online'));
  await settle();
  assert.equal(h.requests.length, 2);
  h.tick(2_000); await settle();
  assert.equal(h.requests.length, 2);
});

test('returning to the visible page refreshes a stale stream immediately', async t => {
  const h = harness(); t.after(h.dispose);
  await settle();
  h.documentTarget.visibilityState = 'hidden';
  h.documentTarget.dispatchEvent(new Event('visibilitychange')); await settle();
  assert.equal(h.requests.length, 1);
  h.documentTarget.visibilityState = 'visible';
  h.documentTarget.dispatchEvent(new Event('visibilitychange')); await settle();
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[0].cancelled, true);
});

test('heartbeat frames keep an idle but healthy connection alive', async t => {
  const h = harness(); t.after(h.dispose);
  await settle();
  for (let count = 0; count < 6; count++) {
    h.tick(15_000); h.requests[0].send({ type: 'ping' }); await settle();
  }
  assert.equal(h.requests.length, 1);
});

test('closing a subscription clears retry timers and prevents event-driven reconnects', async () => {
  const h = harness();
  await settle(); h.requests[0].fail(); await settle();
  h.dispose(); await settle();
  assert.equal(h.timers.size, 0);
  h.windowTarget.dispatchEvent(new Event('online'));
  h.documentTarget.dispatchEvent(new Event('visibilitychange'));
  h.tick(100_000); await settle();
  assert.equal(h.requests.length, 1);
});

test('SSE with CRLF line endings still delivers snapshots', async t => {
  const h = harness(); t.after(h.dispose);
  await settle(); h.requests[0].send(snapshot('完整输出'), '\r\n');
  await settle(); h.tick(80);
  assert.equal(h.states[0]['call-1']?.preview, '完整输出');
});

test('a stalled header request is timed out and retried', async t => {
  const h = harness('pending'); t.after(h.dispose);
  await settle(); h.tick(45_000); await settle();
  h.setFetchMode('stream'); h.tick(2_000); await settle();
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[0].signal.aborted, true);
});

test('a response arriving after abort cannot terminate the reconnect loop', async t => {
  const h = harness('late-response'); t.after(h.dispose);
  await settle(); h.tick(45_000); await settle();
  h.setFetchMode('stream'); h.tick(2_000); await settle();
  assert.equal(h.requests.length, 2);
});

test('a reconnect snapshot removes missing active sessions and keeps terminal history', async t => {
  const h = harness(); t.after(h.dispose);
  await settle();
  h.requests[0].send({type: 'snapshot', sessions: [session('call-1'), session('call-done', 'completed')]});
  await settle(); h.tick(80);
  assert.deepEqual(Object.keys(h.states[0]).sort(), ['call-1', 'call-done']);

  h.requests[0].end(); await settle(); h.tick(2_000); await settle();
  assert.equal(h.requests.length, 2);
  h.requests[1].send({type: 'snapshot', sessions: []});
  await settle(); h.tick(80);
  assert.deepEqual(Object.keys(h.states[0]), ['call-done']);
  assert.equal(h.states[0]['call-done'].phase, 'completed');
  assert.equal(h.states[1], 'connected');
});

test('a reconnect snapshot keeps an active session that the service still reports', async t => {
  const h = harness(); t.after(h.dispose);
  await settle(); h.requests[0].send(snapshot('first')); await settle(); h.tick(80);
  h.requests[0].end(); await settle(); h.tick(2_000); await settle();
  h.requests[1].send(snapshot('latest after reconnect', 2)); await settle(); h.tick(80);
  assert.equal(h.states[0]['call-1'].phase, 'streaming');
  assert.equal(h.states[0]['call-1'].preview, 'latest after reconnect');
});

test('new calls after the reconnect snapshot survive the same flush while missing calls expire', async t => {
  const h = harness(); t.after(h.dispose);
  await settle();
  const phases = ['requesting', 'streaming', 'validating', 'repairing', 'failed', 'cancelled'];
  h.requests[0].send({ type: 'snapshot', sessions: phases.map(phase => session(phase, phase)) });
  await settle(); h.tick(80);
  h.requests[0].end(); await settle();
  assert.equal(Object.keys(h.states[0]).length, phases.length);
  h.tick(2_000); await settle();
  const send = h.requests[1].send;
  send({ type: 'snapshot', sessions: [] });
  const at = '2026-10-05T00:01:00Z';
  send({ type: 'event', event: { type: 'session_started', context: session('new').context, seq: 1, at } });
  send({ type: 'event', event: { type: 'output_delta', interactionId: 'new', content: 'ok', totalChars: 2, seq: 2, at } });
  await settle(); h.tick(80);
  assert.deepEqual(Object.keys(h.states[0]).sort(), ['cancelled', 'failed', 'new']);
  assert.equal(h.states[0].new.preview, 'ok');
});
