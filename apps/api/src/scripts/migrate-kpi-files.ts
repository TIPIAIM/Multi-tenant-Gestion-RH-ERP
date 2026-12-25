import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import mongoose, { type Types } from "mongoose";
import { connectDatabase, disconnectDatabase } from "../config/database.js";
import { kpiLocalStorage, openKpiCloudEvidence, uploadKpiEvidence } from "../modules/files/kpi-storage.js";
import { RoadmapModel } from "../modules/roadmaps/roadmap.model.js";
import { TaskModel } from "../modules/tasks/task.models.js";

type LegacyFile = {
  originalName?: string;
  originalFileName?: string;
  mimeType: string;
  storagePath?: string;
  storedFileName?: string;
  storagePublicId?: string;
  size?: number;
  sizeBytes?: number;
};
type Item = { _id: Types.ObjectId; file?: LegacyFile; kpiFile?: LegacyFile };
type RecordWithKpis = { _id: Types.ObjectId; tenantId: Types.ObjectId; items?: Item[]; kpis?: Item[] };

const apply = process.argv.includes("--apply");
const counts = { alreadyInCloud: 0, ready: 0, migrated: 0, missing: 0, changed: 0, failed: 0 };
const sources = [
  { name: RoadmapModel.collection.name, module: "roadmaps", array: "items", field: "kpiFile" },
  { name: TaskModel.collection.name, module: "tasks", array: "kpis", field: "file" },
] as const;

try {
  await connectDatabase();
  for (const source of sources) {
    const collection = mongoose.connection.db!.collection<RecordWithKpis>(source.name);
    const fieldPath = `${source.array}.${source.field}`;
    const cursor = collection.find({ [fieldPath]: { $exists: true } }, {
      projection: { _id: 1, tenantId: 1, [source.array]: 1 },
    });
    for await (const record of cursor) {
      const scope = { tenantId: String(record.tenantId), recordId: String(record._id), module: source.module };
      for (const [index, item] of (record[source.array] ?? []).entries()) {
        const file = item[source.field];
        if (!file) continue;
        if (file.storagePublicId) {
          counts.alreadyInCloud++;
          continue;
        }
        const originalName = file.originalName ?? file.originalFileName ?? "piece-kpi.bin";
        const evidence = { ...file, originalName };
        const reference = `${source.module}/${record._id}/${item._id}`;
        try {
          const local = kpiLocalStorage(scope, evidence);
          if (!local) {
            counts.missing++;
            console.warn(`Pièce locale introuvable : ${reference}`);
            continue;
          }
          counts.ready++;
          if (!apply) continue;

          const buffer = await readFile(local.path);
          const expectedBytes = file.size ?? file.sizeBytes;
          if (expectedBytes !== undefined && buffer.length !== expectedBytes) {
            throw new Error("La taille locale diffère de celle enregistrée.");
          }
          const expectedHash = createHash("sha256").update(buffer).digest("hex");
          const key = createHash("sha256").update(`${item._id}:${expectedHash}`).digest("hex");
          const storagePublicId = await uploadKpiEvidence(scope, originalName, buffer, key);
          const remote = await openKpiCloudEvidence(scope, { ...evidence, storagePublicId });
          if (!remote) throw new Error("La copie Cloudinary est indisponible.");
          const remoteHash = createHash("sha256");
          for await (const chunk of remote.stream) remoteHash.update(chunk);
          if (remoteHash.digest("hex") !== expectedHash) throw new Error("La copie Cloudinary ne correspond pas à l’original.");

          const slot = `${source.array}.${index}`;
          const result = await collection.updateOne(
            { _id: record._id, tenantId: record.tenantId, [`${slot}._id`]: item._id, [`${slot}.${source.field}`]: file },
            { $set: { [`${slot}.${source.field}.storagePublicId`]: storagePublicId } },
          );
          if (result.modifiedCount) counts.migrated++;
          else counts.changed++;
        } catch (error) {
          counts.failed++;
          const message = error instanceof Error ? error.message : "Échec du stockage.";
          console.warn(`Migration impossible pour ${reference} : ${message}`);
        }
      }
    }
  }
} finally {
  await disconnectDatabase();
}

console.log(JSON.stringify({ mode: apply ? "migration" : "inventaire", ...counts }));
if (counts.missing || counts.changed || counts.failed) process.exitCode = 1;
