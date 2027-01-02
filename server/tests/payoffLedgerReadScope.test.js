const test = require("node:test");
const assert = require("node:assert/strict");
const { PayoffLedgerSyncService } = require("../dist/services/payoff/PayoffLedgerSyncService");
const { withPayoffLedgerReadScope } = require("../dist/services/payoff/readScope");

function emptyLedger(t, outline = null) {
  const service = new PayoffLedgerSyncService(async () => outline);
  t.mock.method(service, "loadLedgerRows", async () => []);
  t.mock.method(service, "resolveEffectiveProgressForRead", async () => ({ kind: "zero" }));
  t.mock.method(service, "syncLedger", async () => ({ synced: true }));
  return service;
}

test("empty ledger reads never start synchronization, even on concurrent refresh", async (t) => {
  const service = emptyLedger(t);
  const expected = await service.getPayoffLedger("book", { syncIfMissing: false });
  const reads = await Promise.all([
    service.getPayoffLedger("book"),
    service.getPayoffLedger("book", { chapterOrder: 2 }),
    service.getPayoffLedger("book", { provider: "deepseek", model: "test" }),
  ]);
  assert.deepEqual(expected.items, []);
  assert.equal(expected.summary.totalCount, 0);
  for (const result of reads) assert.deepEqual(result, expected);
  assert.equal(service.syncLedger.mock.callCount(), 0);
});

test("only explicit opt-in outside the read scope can initialize an empty ledger", async (t) => {
  const service = emptyLedger(t);
  const options = { syncIfMissing: true };
  const [scoped, explicit] = await Promise.all([
    withPayoffLedgerReadScope(() => service.getPayoffLedger("book", options)),
    service.getPayoffLedger("book", options),
  ]);
  assert.deepEqual(scoped, await service.getPayoffLedger("book"));
  assert.deepEqual(explicit, { synced: true });
  assert.equal(service.syncLedger.mock.callCount(), 1);
  assert.deepEqual(service.syncLedger.mock.calls[0].arguments, ["book", options]);
});

test("an outline or existing ledger prevents initialization even with opt-in", async (t) => {
  const planned = emptyLedger(t, { plans: [] });
  const options = { syncIfMissing: true };
  const result = await planned.getPayoffLedger("book", options);
  assert.deepEqual(result.plans, []);
  assert.equal(planned.syncLedger.mock.callCount(), 0);

  const service = emptyLedger(t);
  service.loadLedgerRows.mock.mockImplementation(async () => [{
    id: "payoff", ledgerKey: "one", novelId: "book", title: "旧伏笔", currentStatus: "setup",
    createdAt: new Date(0), updatedAt: new Date(0),
  }]);
  const saved = await service.getPayoffLedger("book", options);
  assert.equal(saved.items[0].ledgerKey, "one");
  assert.deepEqual(await withPayoffLedgerReadScope(() => service.getPayoffLedger("book")), saved);
  assert.equal(service.syncLedger.mock.callCount(), 0);
});

test("ledger read failures propagate without attempting sync", async (t) => {
  const service = emptyLedger(t);
  service.loadLedgerRows.mock.mockImplementation(async () => { throw new Error("read failed"); });
  await assert.rejects(service.getPayoffLedger("book"), /read failed/);
  await assert.rejects(withPayoffLedgerReadScope(() => service.getPayoffLedger("book")), /read failed/);
  assert.equal(service.syncLedger.mock.callCount(), 0);
});
