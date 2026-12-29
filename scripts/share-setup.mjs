// Turns on sharing from Voice Memos: cloud audio storage (R2) + a processing queue, then redeploys.
// Run with: npm run share-setup
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const run = (args) => spawnSync("npx", ["wrangler", ...args], { encoding: "utf8", shell: process.platform === "win32" });
const say = (s) => console.log(`\n> ${s}`);
const both = (r) => `${r.stdout || ""}\n${r.stderr || ""}`;

say("Creating cloud audio storage (R2 bucket recap-audio)");
const r2 = run(["r2", "bucket", "create", "recap-audio"]);
if (r2.status !== 0 && !/already exists|already own/i.test(both(r2))) {
  if (/enable R2|10042/i.test(both(r2))) {
    console.log("\nR2 isn't switched on for your account yet. Open https://dash.cloudflare.com/?to=/:account/r2/overview,");
    console.log("click to enable R2 (the first 10 GB are free), then run npm run share-setup again.");
  } else console.log(both(r2));
  process.exit(1);
}

say("Creating the processing queue (recap-jobs)");
const q = run(["queues", "create", "recap-jobs"]);
const queueOk = q.status === 0 || /already (exists|taken)|in use/i.test(both(q));
if (!queueOk) console.log("Queue not created, so Recap will process shared memos without it (fine for memos under about 20 minutes).\n" + both(q));

let config = readFileSync("wrangler.jsonc", "utf8");
if (!/"r2_buckets"\s*:/.test(config.replace(/\/\/.*$/gm, ""))) {
  const add = [
    `  "r2_buckets": [{ "binding": "AUDIO", "bucket_name": "recap-audio" }]`,
    queueOk
      ? `  "queues": {\n    "producers": [{ "binding": "JOBS", "queue": "recap-jobs" }],\n    "consumers": [{ "queue": "recap-jobs", "max_batch_size": 1, "max_retries": 1 }]\n  }`
      : null,
  ].filter(Boolean);
  config = config.replace(/"observability":\s*\{\s*"enabled":\s*true\s*\}/, (m) => `${m},\n${add.join(",\n")}`);
  writeFileSync("wrangler.jsonc", config);
  say("Updated wrangler.jsonc");
}

say("Building and deploying");
if (spawnSync("npx", ["vite", "build"], { stdio: "inherit", shell: process.platform === "win32" }).status !== 0) process.exit(1);
const dep = spawnSync("npx", ["wrangler", "deploy"], { stdio: "inherit", shell: process.platform === "win32" });
if (dep.status !== 0) process.exit(1);

say("Done. In Recap, tap Share from Voice Memos (bottom of the list) and follow the steps on your iPhone.");
