/**
 * Throwaway validation of firestore.rules against the Firestore emulator.
 * Not a *.test.* file — CI would otherwise pick it up and require the emulator.
 *
 * Usage: node scripts/validate-firestore-rules.mjs
 */
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { createServer } from "node:net";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rulesPath = resolve(root, "firestore.rules");
const projectId = "demo-slowka-rules";
const require = createRequire(import.meta.url);

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((err) => (err ? reject(err) : resolvePort(port)));
    });
    server.on("error", reject);
  });
}

function run(cmd, args, opts = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(cmd, args, { stdio: "inherit", ...opts });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolveRun();
      else reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`));
    });
  });
}

function accuracyPayload(wordCount) {
  const words = {};
  for (let i = 0; i < wordCount; i += 1) {
    words[`w-${i}`] = [1, 1, 100, 1, 1, 0];
  }
  return { words, updatedAt: "2026-06-01T00:00:00.000Z" };
}

function progressPayload(wordCount) {
  const words = {};
  for (let i = 0; i < wordCount; i += 1) {
    words[`w-${i}`] = [1_700_000_000_000, -1];
  }
  return { words, updatedAt: "2026-06-01T00:00:00.000Z" };
}

function goalPayload(extra = {}) {
  return {
    kind: "weekly",
    target: 10,
    startDay: "2026-01-01",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...extra,
  };
}

function wordPayload(id) {
  return {
    id,
    pos: "noun",
    pair: ["en", "pl"],
    forms: {
      en: { text: "cat", accepted: [{ text: "cat" }] },
      pl: { text: "kot", accepted: [{ text: "kot" }] },
    },
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
  };
}

function packPayload(count) {
  const words = {};
  for (let i = 0; i < count; i += 1) {
    const id = `custom-${i}`;
    words[id] = wordPayload(id);
  }
  return { words, updatedAt: "2026-06-01T00:00:00.000Z" };
}

async function main() {
  const rules = readFileSync(rulesPath, "utf8");
  assert(rules.includes("^[a-z]{2}_[a-z]{2}(_[1-7])?$"), "rules must allow shard ids");
  assert(rules.includes("data.words.size() <= 1500"), "per-doc cap must stay 1500");
  assert(rules.includes("match /users/{userId}/wordPacks/{packId}"), "rules must keep wordPacks");
  assert(rules.includes("data.words.size() <= 500"), "word pack key cap must stay 500");
  assert(rules.includes("match /users/{userId}/goals/{pairId}"), "rules must allow goals");
  assert(rules.includes("match /users/{userId}/progress/{docId}"), "rules must allow progress");
  assert(rules.includes("^[a-z]{2}_[a-z]{2}_[0-7]$"), "progress shards are 0..7");

  // v4 peers firebase ^11 (this app); v5+/v6 need newer firebase majors.
  // Install both in one shot — a second npm install can prune the first package.
  await run("npm", [
    "install",
    "--no-save",
    "--no-package-lock",
    "--legacy-peer-deps",
    "firebase",
    "@firebase/rules-unit-testing@4.0.1",
  ]);
  require.resolve(join("@firebase/rules-unit-testing", "package.json"));
  require.resolve(join("firebase", "package.json"));

  const port = await freePort();
  const tempDir = mkdtempSync(join(tmpdir(), "slowka-rules-"));
  const configPath = join(tempDir, "firebase.json");
  writeFileSync(
    configPath,
    JSON.stringify(
      {
        firestore: { rules: rulesPath },
        emulators: {
          firestore: { host: "127.0.0.1", port },
          ui: { enabled: false },
        },
      },
      null,
      2,
    ),
  );

  const emu = spawn(
    "npx",
    [
      "--yes",
      "firebase-tools@13.29.1",
      "emulators:start",
      "--only",
      "firestore",
      "--project",
      projectId,
      "--config",
      configPath,
    ],
    {
      cwd: root,
      env: { ...process.env, FIRESTORE_EMULATOR_HOST: `127.0.0.1:${port}` },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );

  let logs = "";
  emu.stdout.on("data", (chunk) => {
    logs += chunk.toString();
  });
  emu.stderr.on("data", (chunk) => {
    logs += chunk.toString();
  });

  try {
    const started = Date.now();
    let ready = false;
    while (Date.now() - started < 120_000) {
      if (logs.includes("All emulators ready") || logs.includes("Firestore Emulator")) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/`);
          if (res.status) {
            ready = true;
            break;
          }
        } catch {
          // keep waiting
        }
      }
      if (emu.exitCode != null) throw new Error(`emulator exited (${emu.exitCode})\n${logs}`);
      await sleep(250);
    }
    assert(ready, `emulator not ready\n${logs}`);

    const testing = await import("@firebase/rules-unit-testing");
    const { doc, setDoc, getDoc } = await import("firebase/firestore");

    const env = await testing.initializeTestEnvironment({
      projectId,
      firestore: {
        host: "127.0.0.1",
        port,
        rules,
      },
    });

    try {
      const alice = env.authenticatedContext("alice");
      const bob = env.authenticatedContext("bob");
      const aliceDb = alice.firestore();
      const bobDb = bob.firestore();

      await testing.assertSucceeds(setDoc(doc(aliceDb, "users/alice/accuracy/en_pl"), accuracyPayload(2)));
      await testing.assertSucceeds(setDoc(doc(aliceDb, "users/alice/accuracy/en_pl_3"), accuracyPayload(2)));
      await testing.assertSucceeds(getDoc(doc(aliceDb, "users/alice/accuracy/en_pl")));

      await testing.assertFails(setDoc(doc(aliceDb, "users/alice/accuracy/en_de"), accuracyPayload(1501)));
      await testing.assertFails(setDoc(doc(aliceDb, "users/alice/accuracy/en_pl_8"), accuracyPayload(1)));
      await testing.assertFails(setDoc(doc(aliceDb, "users/alice/accuracy/en_en"), accuracyPayload(1)));
      await testing.assertFails(getDoc(doc(bobDb, "users/alice/accuracy/en_pl")));
      await testing.assertFails(setDoc(doc(bobDb, "users/alice/accuracy/en_pl_1"), accuracyPayload(1)));

      await testing.assertSucceeds(
        setDoc(doc(aliceDb, "users/alice/wordPacks/meta"), { shardCount: 16, schemaVersion: 1 }),
      );
      await testing.assertSucceeds(setDoc(doc(aliceDb, "users/alice/wordPacks/0"), packPayload(2)));
      await testing.assertSucceeds(getDoc(doc(aliceDb, "users/alice/wordPacks/0")));
      await testing.assertFails(setDoc(doc(aliceDb, "users/alice/wordPacks/0"), packPayload(501)));
      await testing.assertFails(
        setDoc(doc(aliceDb, "users/alice/wordPacks/meta"), { shardCount: 16, schemaVersion: 2 }),
      );
      await testing.assertFails(setDoc(doc(aliceDb, "users/alice/wordPacks/not-a-shard"), packPayload(1)));
      await testing.assertFails(getDoc(doc(bobDb, "users/alice/wordPacks/0")));
      await testing.assertFails(setDoc(doc(bobDb, "users/alice/wordPacks/1"), packPayload(1)));
      await testing.assertSucceeds(setDoc(doc(aliceDb, "users/alice/words/custom-legacy"), wordPayload("custom-legacy")));

      await testing.assertSucceeds(setDoc(doc(aliceDb, "users/alice/goals/de_en"), goalPayload()));
      await testing.assertSucceeds(
        setDoc(
          doc(aliceDb, "users/alice/goals/de_en"),
          goalPayload({ removed: true, kind: "total", endDay: "2026-12-31" }),
        ),
      );
      await testing.assertSucceeds(setDoc(doc(aliceDb, "users/alice/progress/de_en_3"), progressPayload(2)));
      await testing.assertFails(setDoc(doc(aliceDb, "users/alice/goals/en_de"), goalPayload())); // a < b required
      await testing.assertFails(setDoc(doc(aliceDb, "users/alice/progress/de_en_8"), progressPayload(1)));
      await testing.assertFails(setDoc(doc(aliceDb, "users/alice/progress/de_en_0"), progressPayload(1501)));
      await testing.assertFails(getDoc(doc(bobDb, "users/alice/goals/de_en")));
      await testing.assertFails(setDoc(doc(bobDb, "users/alice/progress/de_en_1"), progressPayload(1)));

      console.log("firestore.rules emulator checks passed");
    } finally {
      await env.cleanup().catch(() => undefined);
    }
  } finally {
    try {
      process.kill(-emu.pid, "SIGKILL");
    } catch {
      emu.kill("SIGKILL");
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
