// Run under Node 24 on a Windows build host. Never use a real profile or database.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { request } from "node:https";
import { X509Certificate, randomUUID } from "node:crypto";
import { checkLegacy } from "./legacy-check.mjs";
const { chromium } = createRequire(
  new URL("../frontend/package.json", import.meta.url),
)("playwright-core");
const dir = mkdtempSync(resolve(".tmp", "发行 QA-"));
const setup = join(dir, "Setup.exe");
const release = "dist/TaskFlow-4.0.0-RC2-Setup.exe";
const fromRC1 = process.argv.includes("--rc1");
const migrationOnly = process.argv.includes("--migration-only");
const fresh = process.argv.includes("--fresh");
copyFileSync(
  migrationOnly || fresh
    ? release
    : fromRC1
      ? "dist/TaskFlow-4.0.0-RC1-Setup.exe"
      : "dist/TaskFlow-3.12.0-RC1-Setup.exe",
  setup,
);
const home = join(dir, "TaskFlow"),
  program = join(home, "program"),
  exe = join(program, "TaskFlow.exe");
const db = join(home, "Data", "taskflow.sqlite3");
const python = join(program, "python", "python.exe");
const options = {
  cwd: dir,
  windowsHide: true,
  timeout: 60000,
  encoding: "utf8",
  env: {
    SystemRoot: process.env.SystemRoot,
    WINDIR: process.env.WINDIR,
    PATH: process.env.SystemRoot + "\\System32",
    TEMP: dir,
    TMP: dir,
    USERPROFILE: dir,
    LOCALAPPDATA: dir,
    APPDATA: dir,
  },
};
function install(...args) {
  execFileSync(setup, ["--portable", "--quiet", ...args], options);
}
function expectBusy(file, args) {
  const second = spawnSync(file, args, options);
  assert.equal(second.status, 2, second.stderr);
}
install();
assert(existsSync(exe) && existsSync(join(home, "TaskFlow.lnk")));
assert(!existsSync(db));
console.log("Isolated EXE install and shortcut OK");
if (migrationOnly) {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    await checkLegacy({ dir, home, program, exe, python, options, browser });
    install("--uninstall");
  } finally {
    await browser.close();
  }
} else {
  await lifecycle();
}
async function lifecycle() {
  const busy = createServer((s) => s.destroy());
  busy.listen(18765, "127.0.0.1");
  await once(busy, "listening");
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  let child;
  async function start(first, recovery = false) {
    child = spawn(
      exe,
      recovery ? ["--probe", "--recover"] : ["--probe"],
      options,
    );
    child.stderr.on("data", (data) => process.stderr.write(data));
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    if (recovery) assert.equal((await lines.next()).value, "RECOVERED");
    const line = (await lines.next()).value;
    if (
      !line ||
      !/^http:\/\/127\.0\.0\.1:\d+\/app\/#desktop=[\w-]{43}$/.test(line)
    )
      throw Error("Launcher did not return its browser entry");
    const url = new URL(line);
    assert.equal(url.port === "18765", !first);
    const page = await browser.newPage({ serviceWorkers: "block" });
    const external = [];
    await page.route("**/*", (r) => {
      if (new URL(r.request().url()).origin === url.origin) return r.continue();
      external.push(new URL(r.request().url()).hostname);
      return r.abort();
    });
    page.setDefaultTimeout(10000);
    await page.goto(line);
    await page.locator(".quick input").waitFor();
    assert(!page.url().includes("#"));
    assert.deepEqual(external, []);
    const replay = await page.request.post(url.origin + "/desktop/session", {
      data: { ticket: url.hash.slice(9) },
    });
    assert.equal(replay.status(), 403);
    assert.equal(
      (await page.request.get(url.origin + "/api/v1/tasks")).status(),
      401,
    );
    return page;
  }
  async function close(page) {
    const finished = once(child, "exit");
    child.stdin.end("EXIT\n");
    assert.equal((await finished)[0], 0);
    child = null;
    await page.close();
  }
  async function workspaceRecords(page, seed = false) {
    return page.evaluate(async (seed) => {
      const call = async (path, data) => {
        const response = await fetch("/api/v1/" + path, {
          method: data ? "POST" : "GET",
          headers: {
            Authorization: "Bearer " + sessionStorage.getItem("taskflow_token"),
            "Content-Type": "application/json",
          },
          body: data ? JSON.stringify(data) : undefined,
        });
        if (!response.ok) throw Error(path + " " + response.status);
        return response.json();
      };
      if (seed) {
        const project = await call("projects", {
          name: "候选版验证",
          color: "#223366",
        });
        const item = await call("tasks", {
          title: "保留日程",
          project_id: project.id,
          planned_date: "2032-05-14",
          due_date: "2032-05-14T13:00:00Z",
          reminder_minutes: 30,
          schedule: { minutes: 45, start: "12:00", alerts: [10, 0] },
          tags: ["验收"],
          subtasks: [{ title: "保留子任务", done: true }],
        });
        await call("focus", {
          task_id: item.id,
          minutes: 18,
          session_id: crypto.randomUUID().replaceAll("-", ""),
        });
      }
      return (await call("backups/current")).records;
    }, seed);
  }
  try {
    let page = await start(true);
    expectBusy(exe, ["--probe"]);
    expectBusy(setup, ["--portable", "--quiet"]);
    const task = "离线发行测试甲";
    await page.locator(".quick input").fill(task);
    await page.locator(".quick input").press("Enter");
    await page.locator(".task strong").getByText(task).waitFor();
    const results = await page.evaluate(async () => {
      const call = async (path, body) => {
        const res = await fetch("/api/v1" + path, {
          method: body ? "POST" : "GET",
          headers: {
            Authorization: "Bearer " + sessionStorage.getItem("taskflow_token"),
            "Content-Type": "application/json",
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        return [res.status, await res.json()];
      };
      const state = (await call("/sync/status"))[1];
      const blocked = (await call("/sync/pair", {}))[0];
      const snap = (await call("/backups/baseline"))[1];
      const add = (await call("/tasks", { title: "仅用于恢复测试" }))[0];
      const stale = (
        await call("/backups/restore", { ...snap, mode: "replace" })
      )[0];
      const current = (await call("/backups/baseline"))[1];
      const restore = (
        await call("/backups/restore", {
          ...snap,
          baseline: current.baseline,
          mode: "replace",
        })
      )[0];
      const count = (await call("/tasks"))[1].total;
      return [state.enabled, blocked, add, stale, restore, count];
    });
    assert.deepEqual(results, [false, 409, 201, 409, 200, 1]);
    const beforeUpgrade = fromRC1 ? await workspaceRecords(page, true) : null;
    if (fromRC1) assert.equal(beforeUpgrade.length, 4);
    console.log(
      "First launch, offline UI, port fallback, single instance, session replay, disabled LAN and restore OK",
    );
    await close(page);
    busy.close();
    // Recreate the old schema with the bundled migration and synthetic data only.
    if (!fromRC1)
      execFileSync(
        python,
        [
          "-I",
          "-B",
          "-c",
          "import os,sys; os.environ['DATABASE_URL']='sqlite+aiosqlite:///'+sys.argv[1]; from alembic import command; from alembic.config import Config; command.downgrade(Config('alembic.ini'),'0005_backups')",
          db.replaceAll("\\", "/"),
        ],
        { ...options, cwd: program },
      );
    const bytes = readFileSync(db);
    assert(bytes.length > 0);
    assert.equal(
      readFileSync(join(program, "version.txt"), "ascii"),
      fresh || fromRC1 ? "4.0.0" : "3.12.0",
    );
    copyFileSync(release, setup);
    if (fromRC1) {
      // Registration fails if an unrelated directory occupies the shortcut path.
      const shortcut = join(home, "TaskFlow.lnk");
      const { renameSync, rmdirSync } = await import("node:fs");
      const savedExe = readFileSync(exe);
      renameSync(shortcut, shortcut + ".saved");
      mkdirSync(shortcut);
      assert.throws(() => install());
      assert.deepEqual(readFileSync(exe), savedExe);
      assert.deepEqual(readFileSync(db), bytes);
      assert(!readdirSync(home).some((n) => /^(stage|old)-/.test(n)));
      rmdirSync(shortcut);
      renameSync(shortcut + ".saved", shortcut);
      console.log(
        "Shortcut collision: prior program and database retained, no staged files",
      );
    }
    install();
    assert.deepEqual(readFileSync(db), bytes);
    assert.equal(readFileSync(join(program, "version.txt"), "ascii"), "4.0.0");
    page = await start(false);
    await page.locator(".task strong").getByText(task).waitFor();
    if (fromRC1) assert.deepEqual(await workspaceRecords(page), beforeUpgrade);
    await close(page);
    const snapshots = readdirSync(join(home, "Data")).filter((n) =>
      n.startsWith("pre-upgrade-"),
    );
    assert.equal(snapshots.length, fromRC1 ? 0 : 1);
    console.log(
      fromRC1
        ? "RC1 current schema, projects, task schedules, reminders, subtasks and focus links intact"
        : "0005 -> 0006, pre-migration snapshot and existing task OK",
    );
    const saved = readFileSync(db);
    install("--uninstall");
    assert(!existsSync(exe) && !existsSync(join(home, "TaskFlow.lnk")));
    assert.deepEqual(readFileSync(db), saved);
    install();
    page = await start(false);
    await page.locator(".task strong").getByText(task).waitFor();
    if (fromRC1) assert.deepEqual(await workspaceRecords(page), beforeUpgrade);
    await close(page);
    await checkGateway();
    if (fresh) {
      const folder = join(home, "Data", "Legacy"),
        marker = join(home, "Data", "use-legacy");
      mkdirSync(folder);
      const oldDb = join(folder, "taskflow.sqlite3");
      const backup = join(folder, "before-import.sqlite3");
      writeFileSync(backup, "synthetic backup");
      for (const input of [null, "", "invalid SQLite fixture"]) {
        if (input !== null) writeFileSync(oldDb, input);
        writeFileSync(marker, "");
        const declined = spawn(exe, ["--probe"], options);
        assert.equal((await once(declined, "exit"))[0], 1);
        assert(existsSync(marker));
        page = await start(false, true);
        await page.locator(".task strong").getByText(task).waitFor();
        await close(page);
        assert(!existsSync(marker));
        assert.equal(
          existsSync(oldDb) ? readFileSync(oldDb, "utf8") : null,
          input,
        );
        assert.equal(readFileSync(backup, "utf8"), "synthetic backup");
      }
      console.log(
        "Missing, empty and damaged imports: declined and confirmed recovery OK, original bytes unchanged",
      );
    }
    install("--uninstall");
    console.log(
      (fresh
        ? "4.0 fresh install and repair"
        : fromRC1
          ? "RC1 -> RC2 upgrade"
          : "3.12 -> 4.0 upgrade") +
        ", exit/restart, uninstall, reinstall and data retention OK",
    );
  } finally {
    if (child && !child.killed) child.stdin.end();
    if (busy.listening) busy.close();
    await browser.close();
  }
}

async function checkGateway() {
  // Substitute adapter enumeration only. The service and TLS endpoints come from Setup.exe.
  const folder = join(home, "Data");
  const proc = spawn(
    python,
    [
      "-I",
      "-B",
      "-u",
      "-c",
      "import desktop,asyncio; desktop.addresses=lambda:['127.0.0.1']; asyncio.run(desktop.main())",
      folder,
    ],
    { ...options, cwd: program },
  );
  proc.stderr.on("data", (data) => process.stderr.write(data));
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  async function command(cmd) {
    if (cmd) proc.stdin.write(cmd + "\n");
    return (await lines.next()).value;
  }
  try {
    assert.match(await command(), /^READY /);
    const url = new URL((await command("OPEN")).slice(4));
    const local = async (path, body, key) => {
      const res = await fetch(url.origin + path, {
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          ...(key ? { Authorization: "Bearer " + key } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      assert(res.ok, "Local request failed: " + path + " " + res.status);
      return res.json();
    };
    const token = (
      await local("/desktop/session", { ticket: url.hash.slice(9) })
    ).access_token;
    assert.equal(await command("LAN 127.0.0.1"), "LAN 127.0.0.1");
    const invite = (await local("/api/v1/sync/pair", {}, token)).code.split(
      "|",
    );
    const ca = readFileSync(join(folder, "phone.crt"));
    assert(
      new X509Certificate(ca).fingerprint256
        .replaceAll(":", "")
        .toLowerCase() === invite[2],
    );
    const phone = (path, key, body) =>
      new Promise((resolve, reject) => {
        const req = request(
          {
            hostname: "127.0.0.1",
            port: 8766,
            method: "POST",
            path: "/api/v1/sync/" + path,
            ca,
            agent: false,
            headers: {
              "X-TaskFlow-Sync": key,
              "Content-Type": "application/json",
            },
          },
          (res) => {
            let data = "";
            res.setEncoding("utf8");
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () =>
              res.statusCode === 200
                ? resolve(JSON.parse(data))
                : reject(
                    Error(
                      "TLS " +
                        res.statusCode +
                        " on " +
                        path +
                        " " +
                        safeReason(data),
                    ),
                  ),
            );
          },
        );
        req.on("error", reject);
        req.end(JSON.stringify(body));
      });
    const link = await phone("connect", invite[4], {});
    await assert.rejects(phone("connect", invite[4], {}), /401/);
    const push = {
      changes: [
        {
          kind: "task",
          uid: randomUUID().replaceAll("-", ""),
          base: null,
          value: {
            title: "合成手机任务",
            project: null,
            previous_status: "todo",
            created_at: "2026-01-01T10:00:00Z",
            completed_at: null,
            deleted_at: null,
          },
        },
      ],
    };
    const reply = await phone("exchange", link.token, push);
    assert(reply.records.some((r) => r.value?.title === "离线发行测试甲"));
    await phone("exchange", link.token, push);
    const tasks = (await local("/api/v1/tasks", null, token)).items;
    assert.equal(tasks.filter((t) => t.title === "合成手机任务").length, 1);
    assert.equal(await command("OFF"), "OFF");
    assert.equal(
      (await local("/api/v1/sync/status", null, token)).enabled,
      false,
    );
    await assert.rejects(
      phone("exchange", link.token, { changes: [] }),
      /ECONNREFUSED/,
    );
    console.log(
      "Packaged TLS loopback pairing, replay, two-way sync, deduplication and shutdown OK",
    );
  } finally {
    const stopped = once(proc, "exit");
    proc.stdin.end();
    await stopped;
  }
}

function safeReason(data) {
  try {
    const detail = JSON.parse(data).detail;
    if (Array.isArray(detail))
      return detail.map((e) => e.loc.join(".") + " " + e.type).join(", ");
    return typeof detail === "string" && detail.length < 120 ? detail : "";
  } catch {
    return "non-JSON response";
  }
}
