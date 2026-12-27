import mongoose from "mongoose";
import { env } from "./env.js";
import { createReadinessCheck } from "../core/readiness.js";
import { performanceConfig } from "./performance.js";

const databaseStates: Record<number, string> = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
  99: "uninitialized",
};

let listenersAttached = false;

function attachDatabaseListeners(): void {
  if (listenersAttached) {
    return;
  }

  mongoose.connection.on("connected", () => {
    console.log(`✅ MongoDB connecté : ${mongoose.connection.host}`);
  });

  mongoose.connection.on("error", (error: Error) => {
    console.error("❌ Erreur MongoDB :", error.message);
  });

  mongoose.connection.on("disconnected", () => {
    console.warn("⚠️ MongoDB déconnecté.");
  });

  listenersAttached = true;
}

export async function connectDatabase(): Promise<void> {
  attachDatabaseListeners();

  console.log("⏳ Connexion à MongoDB Atlas en cours...");

  const config = performanceConfig();
  await mongoose.connect(env.mongoUri, {
    serverSelectionTimeoutMS: 10_000,
    connectTimeoutMS: 10_000,
    maxPoolSize: config.mongoPoolSize,
    minPoolSize: 0,
    maxConnecting: 2,
    maxIdleTimeMS: 60_000,
    waitQueueTimeoutMS: config.mongoWaitMs,
  });
}

export function getDatabaseStatus() {
  const state = mongoose.connection.readyState;

  return {
    state,
    status: databaseStates[state] ?? "unknown",
  };
}

export const checkDatabaseReadiness = createReadinessCheck(getDatabaseStatus, async () => {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database unavailable");
  await db.command({ ping: 1 }, { timeoutMS: 2_000 });
});

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
