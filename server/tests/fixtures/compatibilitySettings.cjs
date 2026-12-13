// Isolate capability persistence from the developer app DB. No HTTP requests.
const { prisma } = require("../../dist/db/prisma.js");
const rows = new Map();
const original = { findMany: prisma.appSetting.findMany, findUnique: prisma.appSetting.findUnique, upsert: prisma.appSetting.upsert, deleteMany: prisma.appSetting.deleteMany };
prisma.appSetting.findMany = async ({ where } = {}) => [...rows]
  .filter(([key]) => {
    if (where?.key?.in) return where.key.in.includes(key);
    if (where?.key?.startsWith) return key.startsWith(where.key.startsWith);
    if (typeof where?.key === "string") return key === where.key;
    return true;
  })
  .map(([key, value]) => ({ key, value }));
prisma.appSetting.findUnique = async ({ where }) => rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null;
prisma.appSetting.upsert = async ({ where, create, update }) => { const value = rows.has(where.key) ? update.value : create.value; rows.set(where.key, value); return { key: where.key, value }; };
prisma.appSetting.deleteMany = async ({ where } = {}) => {
  let count = 0;
  for (const key of [...rows.keys()]) {
    if (typeof where?.key === "string" ? key === where.key : where?.key?.in ? where.key.in.includes(key) : where?.key?.startsWith ? key.startsWith(where.key.startsWith) : true) {
      rows.delete(key);
      count += 1;
    }
  }
  return { count };
};
module.exports = { rows, original };
