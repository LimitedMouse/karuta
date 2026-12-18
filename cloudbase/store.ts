import cloudbase from "@cloudbase/node-sdk";
import type { RoomDocument, RoomStore } from "./service";

export function cloudStore(): RoomStore {
  const app = cloudbase.init({ env: process.env.CLOUDBASE_ENV_ID || cloudbase.SYMBOL_CURRENT_ENV });
  const db = app.database();
  let nextCleanup = 0;
  return {
    async cleanupExpired() {
      // pgdoc does not support TTL indexes. Sweep only on room creation.
      const now = Date.now();
      if (now < nextCleanup) return;
      nextCleanup = now + 300_000;
      try {
        await db.collection("karuta_rooms").where({ expiresAt: db.command.lte(now) }).remove();
      } catch (error) {
        console.warn("Expired room cleanup failed", error);
      }
    },
    async transaction(code, fn) {
      return db.runTransaction(async (transaction: {
        collection(name: string): { doc(id: string): {
          get(): Promise<{ data?: RoomDocument & { _id?: string } }>;
          set(value: RoomDocument): Promise<unknown>;
        } };
      }) => {
        const ref = transaction.collection("karuta_rooms").doc(code);
        const result = await ref.get();
        // Transaction document reads return an object; ordinary reads return an array.
        const raw = result.data;
        const doc = raw ? (({ _id, ...values }) => values)(raw) : undefined;
        const operation = await fn(doc);
        if (operation.doc) {
          // TTL indexes need a BSON date; the game snapshot keeps numeric timestamps.
          // Add this at the database boundary after JSON snapshot sanitization.
          const persisted = { ...operation.doc, expireDate: new Date(operation.doc.expiresAt) };
          await ref.set(persisted);
        }
        return operation.result;
      }, 5);
    },
    async get(code) {
      const result = await db.collection("karuta_rooms").doc(code).get();
      return result.data?.[0] as RoomDocument | undefined;
    },
  };
}

