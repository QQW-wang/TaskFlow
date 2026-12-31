// Only used by windows/accept.mjs. Both services listen on loopback only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { request } from "node:https";
import { join, resolve, delimiter } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

const login = { email: "fixture@example.org", password: randomUUID() };
const account = "旧版测试用户";
function service(program, args, opts) {
  const proc = spawn(program, args, opts);
  proc.stderr.on("data", (data) => process.stderr.write(data));
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  const closed = once(proc, "exit");
  const command = async (cmd) => {
    if (cmd) proc.stdin.write(cmd + "\n");
    const line = await lines.next();
    assert(!line.done, "test process stopped");
    return line.value;
  };
  return {
    command,
    stop: async () => {
      if (!proc.stdin.destroyed) proc.stdin.end();
      assert.equal((await closed)[0], 0);
    },
  };
}

function android() {
  const driver = service(
    join(process.env.JAVA_HOME, "bin", "java"),
    [
      "-cp",
      [resolve(".tmp/mobile-tests"), resolve(".tmp/android-json.jar")].join(
        delimiter,
      ),
      "local.taskflow.mobile.Driver",
    ],
    { windowsHide: true },
  );
  const db = new DatabaseSync(":memory:");
  return {
    close: async () => {
      await driver.stop();
      db.close();
    },
    api: async (path, method = "GET", data = {}) => {
      db.exec("BEGIN");
      let outgoing = { path, method, data };
      for (;;) {
        const message = JSON.parse(
          await driver.command(JSON.stringify(outgoing)),
        );
        if (!message.sql) {
          db.exec(message.error ? "ROLLBACK" : "COMMIT");
          assert(!message.error, message.error);
          return message.data;
        }
        const stmt = db.prepare(message.sql);
        stmt.setReturnArrays(true);
        outgoing = stmt.all(...message.params);
      }
    },
  };
}

function pc(origin) {
  let token;
  return async (path, body, method = body ? "POST" : "GET") => {
    const res = await fetch(origin + "/api/v1" + path, {
      method,
      body: body ? JSON.stringify(body) : undefined,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
    });
    assert(res.ok, path + " HTTP " + res.status);
    const value = await res.json();
    if (path === "/auth/login") token = value.access_token;
    return value;
  };
}
function mobile(folder, invite) {
  const ca = readFileSync(join(folder, "phone.crt"));
  assert(
    new X509Certificate(ca).fingerprint256.replaceAll(":", "").toLowerCase() ===
      invite[2],
  );
  return (path, key, body = {}) =>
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
            "Content-Type": "application/json",
            "X-TaskFlow-Sync": key,
          },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () =>
            res.statusCode === 200
              ? resolve(JSON.parse(text))
              : reject(Error("sync HTTP " + res.statusCode)),
          );
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify(body));
    });
}

export async function checkLegacy({
  dir,
  home,
  program,
  exe,
  python,
  options,
  browser,
}) {
  const data = join(home, "Data"),
    old = join(dir, "script-311"),
    source = join(old, ".local", "taskflow.sqlite3");
  const imported = join(data, "Legacy");
  mkdirSync(old);
  const phone = android();
  const api = phone.api;
  let running;
  async function stop() {
    if (running) {
      const active = running;
      running = null;
      await active.stop();
    }
  }
  const command = (cmd) => running.command(cmd);
  const launcher = async () => {
    running = service(exe, ["--probe"], options);
    const url = await command();
    assert(url.startsWith("http://127.0.0.1:"));
    return url;
  };
  const sendImport = (file) =>
    command("IMPORT " + Buffer.from(file).toString("base64"));
  async function exchange(channel, link) {
    const sent = await api("changes");
    const out = await channel("exchange", link.token, { changes: sent });
    assert.equal(out.conflicts?.length ?? 0, 0);
    assert(await api("apply", "GET", { sent, records: out.records }));
    assert.deepEqual(await api("changes"), []);
    return out.records;
  }
  try {
    await api("create");
    running = service(
      python,
      [
        "-I",
        "-B",
        "-u",
        resolve("windows/old_fixture.py"),
        resolve("dist/TaskFlow-3.11-source.zip"),
        resolve(".tmp/desktop-3.11"),
      ],
      { ...options, cwd: old },
    );
    const oldOrigin = await command();
    assert(oldOrigin.startsWith("http://127.0.0.1:"));
    const original = pc(oldOrigin);
    await original("/auth/register", { ...login, username: account });
    const user = (await original("/auth/login", login)).user;
    const project = await original("/projects", {
      name: "课程",
      color: "#336699",
    });
    const t = await original("/tasks", {
      title: "电脑原条目",
      project_id: project.id,
    });
    const other = await original("/tasks", { title: "手机待改" });
    await original("/focus", {
      minutes: 17,
      task_id: t.id,
      session_id: randomUUID().replaceAll("-", ""),
    });
    const code = (await original("/sync/pair", {})).code.split("|");
    const first = mobile(join(old, ".local"), code);
    const oldLink = await first("connect", code[4]);
    assert(oldLink.workspace === code[3] && oldLink.account === account);
    await exchange(first, oldLink);
    const localTask = (await api("/tasks")).find(
      (item) => item.title === other.title,
    );
    await api("/tasks/" + localTask.id, "PATCH", { title: "手机离线编辑" });
    await original("/tasks/" + t.id, { title: "电脑离线编辑" }, "PATCH");
    const context = await browser.newContext();
    const oldPage = await context.newPage();
    await oldPage.goto(oldOrigin + "/app/");
    const clock = "tf-clock-" + user.id;
    await oldPage.evaluate(
      (key) => localStorage.setItem(key, "[25,830,0,null]"),
      clock,
    );
    await stop();
    console.log(
      "3.11 script, old account, Android store pairing and separate offline edits OK",
    );
    const originalBytes = readFileSync(source);
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.goto(await launcher());
    await page.locator(".quick input").fill("安装版独立数据");
    await page.locator(".quick input").press("Enter");
    await page.locator(".task strong").getByText("安装版独立数据").waitFor();
    const bad = join(dir, "bad.sqlite3");
    writeFileSync(bad, "not a database");
    assert.equal(await sendImport(bad), "IMPORT_ERROR");
    assert(!existsSync(imported));
    assert.equal(await sendImport(source), "SWITCHED");
    await stop();
    assert.deepEqual(readFileSync(source), originalBytes);
    assert.deepEqual(
      readFileSync(join(imported, "before-import.sqlite3")),
      originalBytes,
    );
    const url = await launcher();
    assert(url.endsWith("/app/#legacy"));
    await page.goto(url);
    await page.getByText(/使用原电脑账号登录/).waitFor();
    await page.locator("input[type=email]").fill(login.email);
    await page.locator("input[type=password]").fill(login.password);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.locator(".quick input").waitFor();
    await page.getByText("专注", { exact: true }).first().click();
    await page.getByText("今天已专注 17 分钟").waitFor();
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), clock),
      null,
    );
    assert.equal(
      await oldPage.evaluate((key) => localStorage.getItem(key), clock),
      "[25,830,0,null]",
    );
    await context.close();
    await stop();
    console.log(
      "Rejected damaged input, preserved original, migrated SQL, original login and separate clock origins OK",
    );
    running = service(
      python,
      [
        "-I",
        "-B",
        "-u",
        "-c",
        "import desktop,asyncio; desktop.addresses=lambda:['127.0.0.1']; asyncio.run(desktop.main())",
        data,
      ],
      { ...options, cwd: program },
    );
    const ready = await command();
    assert(ready.startsWith("READY "));
    const restored = pc(new URL(ready.slice(6)).origin);
    assert.equal((await restored("/auth/login", login)).user.id, user.id);
    assert.equal((await restored("/sync/status")).paired, false);
    assert.equal(await command("LAN 127.0.0.1"), "LAN 127.0.0.1");
    const newCode = (await restored("/sync/pair", {})).code.split("|");
    assert(newCode[3] === oldLink.workspace, "bound workspace changed");
    const next = mobile(imported, newCode);
    await assert.rejects(
      next("exchange", oldLink.token, { changes: [] }),
      /401/,
    );
    const link = await next("connect", newCode[4]);
    assert(
      link.workspace === oldLink.workspace && link.account === oldLink.account,
    );
    for (let i = 0; i < 2; i++) {
      await exchange(next, link);
      const tasks = (await restored("/tasks")).items;
      const expected = ["手机离线编辑", "电脑离线编辑"].sort();
      assert.deepEqual(tasks.map((t) => t.title).sort(), expected);
      assert.deepEqual(
        (await api("/tasks")).map((t) => t.title).sort(),
        expected,
      );
      assert.equal(
        tasks.find((item) => item.id === t.id).project_id,
        project.id,
      );
      assert.equal((await restored("/focus")).length, 1);
      assert.equal((await api("/focus")).length, 1);
      assert.equal((await restored("/focus"))[0].task_id, t.id);
    }
    assert.equal(await command("OFF"), "OFF");
    assert.equal(await command("SWITCH"), "SWITCHED");
    await stop();
    const personal = await browser.newPage();
    await personal.goto(await launcher());
    await personal
      .locator(".task strong")
      .getByText("安装版独立数据")
      .waitFor();
    assert.equal(await sendImport(source), "IMPORT_ERROR");
    await personal.close();
    await stop();
    assert.deepEqual(readFileSync(source), originalBytes);
    console.log(
      "Same workspace, fresh pairing only, twice synced, no duplicate/lost changes, independent data and repeat refusal OK",
    );
  } finally {
    await stop();
    await phone.close();
  }
}
