// In-memory transaction delegates for unit tests. SQLite suites cover actual locking.
function budgetTransaction(store) {
  const reservations = new Map();
  return {
    $executeRaw: async (sql, reserved, charged) => {
      if (sql.join("").includes('"usedTokens"')) store.usedTokens += charged;
      return 1;
    },
    bookAnalysis: {
      findUniqueOrThrow: async () => ({ budgetTokens: store.budgetTokens, usedTokens: store.usedTokens, reservationEpoch: 0 }),
    },
    bookAnalysisReservation: {
      create: async ({ data }) => reservations.set(data.id, data),
      deleteMany: async () => ({ count: 0 }),
      aggregate: async () => ({ _sum: { tokens: [...reservations.values()].reduce((sum, row) => sum + row.tokens, 0) } }),
      findUnique: async ({ where }) => reservations.get(where.id),
      delete: async ({ where }) => reservations.delete(where.id),
    },
  };
}

module.exports = { budgetTransaction };
