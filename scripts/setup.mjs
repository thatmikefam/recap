// One-time setup: sign in to Cloudflare, create the database, deploy, set your password.
// Run with: npm run setup
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";

const run = (args, opts = {}) => spawnSync("npx", ["wrangler", ...args], { encoding: "utf8", shell: process.platform === "win32", ...opts });
const say = (s) => console.log(`\n> ${s}`);

say("Checking your Cloudflare sign-in");
if (!/You are logged in|associated with the email/i.test(run(["whoami"]).stdout || "")) {
  say("A browser window opens. Approve Wrangler for your Cloudflare account.");
  if (run(["login"], { stdio: "inherit" }).status !== 0) process.exit(1);
}

let config = readFileSync("wrangler.jsonc", "utf8");
if (config.includes("00000000-0000-0000-0000-000000000000")) {
  say("Creating the database");
  const out = run(["d1", "create", "recap"]);
  let id = (out.stdout + out.stderr).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)?.[0];
  if (!id) {
    // Already exists from an earlier run: look it up.
    const list = run(["d1", "list", "--json"]);
    try {
      id = JSON.parse(list.stdout).find((d) => d.name === "recap")?.uuid;
    } catch {}
  }
  if (!id) {
    console.error(out.stdout, out.stderr);
    process.exit(1);
  }
  config = config.replace("00000000-0000-0000-0000-000000000000", id);
  writeFileSync("wrangler.jsonc", config);
}

say("Setting up tables");
if (run(["d1", "execute", "recap", "--remote", "--file=schema.sql", "--yes"], { stdio: "inherit" }).status !== 0) process.exit(1);

say("Building and deploying");
const build = spawnSync("npx", ["vite", "build"], { stdio: "inherit", shell: process.platform === "win32" });
if (build.status !== 0) process.exit(1);
const dep = run(["deploy"]);
process.stdout.write(dep.stdout);
if (dep.status !== 0) {
  console.error(dep.stderr);
  process.exit(1);
}
const url = dep.stdout.match(/https:\/\/[^\s]+workers\.dev/)?.[0];

const rl = createInterface({ input: process.stdin, output: process.stdout });
let password = "";
while (password.length < 10) password = (await rl.question("\nChoose a password for Recap (10+ characters): ")).trim();
rl.close();
run(["secret", "put", "APP_PASSWORD"], { input: password });
run(["secret", "put", "SESSION_SECRET"], { input: randomBytes(32).toString("hex") });

say(`Done. Open ${url || "your workers.dev URL"} on your computer and phone, sign in, then use Install app.`);
