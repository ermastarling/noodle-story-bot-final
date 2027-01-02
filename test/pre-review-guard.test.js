import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const guardPath = fileURLToPath(new URL("../scripts/pre-review-guard.js", import.meta.url));

// The pre-push hook runs this suite. Inherited GIT_* variables could point these commands at the real repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
env.GIT_CONFIG_GLOBAL = os.devNull;
env.GIT_CONFIG_NOSYSTEM = "1";

// Assembled at runtime so the guard does not flag this file.
const envRead = (name) => `export const value = ${["process", "env", name].join(".")};\n`;
const VIOLATION = envRead("NOODLE_TOTALLY_UNDOCUMENTED");
const FILE = "src/constants.js";
const CLEAN = "export const answer = 42;\n";

function createRepo(t, { baseSource = CLEAN, withOriginMain = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-guard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const git = (...args) => execFileSync("git", args, { cwd: dir, env, encoding: "utf8", stdio: "pipe" });
  const write = (relPath, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, relPath)), { recursive: true });
    fs.writeFileSync(path.join(dir, relPath), content);
  };
  const commit = (message) => {
    git("add", "-A");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", message);
  };
  const guard = ({ args = [], cwd = dir } = {}) => {
    const result = spawnSync(process.execPath, [guardPath, ...args], { cwd, env, encoding: "utf8" });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  };

  git("init", "-q");
  write("README.md", "Documented: NOODLE_DOCUMENTED\n");
  write(".gitignore", "ignored/\n");
  write(FILE, baseSource);
  commit("base");
  if (withOriginMain) git("update-ref", "refs/remotes/origin/main", "HEAD");
  return { dir, git, write, commit, guard };
}

function assertViolation({ status, output }) {
  assert.equal(status, 1, output);
  assert.match(output, /README\.md is missing env var docs: NOODLE_TOTALLY_UNDOCUMENTED/);
}

function assertPass({ status, output }) {
  assert.equal(status, 0, output);
  assert.match(output, /Pre-review guard passed/);
}

test("guard checks unstaged changes", (t) => {
  const repo = createRepo(t);
  repo.write(FILE, CLEAN + VIOLATION);
  assertViolation(repo.guard());
});

test("guard checks staged changes", (t) => {
  const repo = createRepo(t);
  repo.write(FILE, CLEAN + VIOLATION);
  repo.git("add", FILE);
  assertViolation(repo.guard());
});

test("guard checks staged content that the working tree no longer has", (t) => {
  const repo = createRepo(t);
  repo.write(FILE, CLEAN + VIOLATION);
  repo.git("add", FILE);
  repo.write(FILE, CLEAN);
  assertViolation(repo.guard());
});

test("guard checks unstaged changes when other changes are staged", (t) => {
  const repo = createRepo(t);
  repo.write(FILE, `${CLEAN}export const staged = 1;\n`);
  repo.git("add", FILE);
  repo.write(FILE, `${CLEAN}export const staged = 1;\n${VIOLATION}`);
  assertViolation(repo.guard());
});

test("guard checks untracked files but not ignored ones", (t) => {
  const repo = createRepo(t);
  repo.write("ignored/new.js", VIOLATION);
  assertPass(repo.guard());
  repo.write("src/new file.js", VIOLATION);
  assertViolation(repo.guard());
});

test("guard checks every commit since origin/main when the tree is clean", (t) => {
  const repo = createRepo(t);
  repo.write(FILE, CLEAN + VIOLATION);
  repo.commit("violation");
  repo.write("src/later.js", CLEAN);
  repo.commit("later clean commit");
  assertViolation(repo.guard());
});

test("guard still checks commits when the tree has unrelated changes", (t) => {
  const repo = createRepo(t);
  repo.write(FILE, CLEAN + VIOLATION);
  repo.commit("violation");
  repo.write("notes.txt", "stray file\n");
  assertViolation(repo.guard());
});

test("guard accepts a committed violation fixed in the working tree once the fix is staged", (t) => {
  const repo = createRepo(t);
  repo.write(FILE, CLEAN + VIOLATION);
  repo.commit("violation");
  repo.write(FILE, CLEAN + envRead("NOODLE_DOCUMENTED"));
  repo.git("add", FILE);
  assertPass(repo.guard());
});

test("guard checks a staged stream against the staged file, not an unstaged repair", (t) => {
  const repo = createRepo(t);
  const unsafe = `${CLEAN}const out = ${["fs", "createWriteStream"].join(".")}("out.txt");\nout.write("line");\n`;
  const safe = `${unsafe}out.on("error", () => {});\nout.on("drain", () => {});\n`;
  const assertUnsafe = ({ status, output }) => {
    assert.equal(status, 1, output);
    assert.match(output, /out is missing an error listener/);
    assert.match(output, /out\.write\(\.\.\.\) has no visible backpressure handling/);
  };
  repo.write(FILE, unsafe);
  repo.git("add", FILE);
  repo.write(FILE, safe);
  assertUnsafe(repo.guard());
  fs.rmSync(path.join(repo.dir, FILE));
  assertUnsafe(repo.guard());
  repo.write(FILE, safe);
  repo.git("add", FILE);
  assertPass(repo.guard());
  // The other way round: the staged file is safe, the working tree is not.
  repo.write(FILE, unsafe);
  assertUnsafe(repo.guard());
});

test("guard does not let an unstaged line hide a staged problem", (t) => {
  const repo = createRepo(t);
  const numericOnly = `${CLEAN}export const isVoice = (channel) => ${"Number"}(channel.type) === VOICE_TYPE;\n`;
  repo.write(FILE, numericOnly);
  repo.git("add", FILE);
  repo.write(FILE, `${numericOnly}export const names = ["GUILD_VOICE"];\n`);
  const { status, output } = repo.guard();
  assert.equal(status, 1, output);
  assert.match(output, /numeric-only voice channel type checks/);
  repo.git("add", FILE);
  assertPass(repo.guard());
});

test("guard does not combine staged and unstaged lines into a problem that is in neither", (t) => {
  const file = (...lines) => `${CLEAN}export const payload = {\n${lines.join("")}  done: true\n};\n`;
  const spread = `  ...${"buildComponentsV2"}MenuPayload(menu),\n`;
  const row = "  components: rows,\n";
  const repo = createRepo(t, { baseSource: file() });
  repo.write(FILE, file(row));
  repo.git("add", FILE);
  repo.write(FILE, file(spread));
  assertPass(repo.guard());
  repo.write(FILE, file(spread, row));
  const { status, output } = repo.guard();
  assert.equal(status, 1, output);
  assert.match(output, /avoid overwriting components/);
});

test("guard checks a staged env var against the staged README", (t) => {
  const repo = createRepo(t);
  repo.write(FILE, CLEAN + VIOLATION);
  repo.git("add", FILE);
  repo.write("README.md", "Documented: NOODLE_DOCUMENTED, NOODLE_TOTALLY_UNDOCUMENTED\n");
  assertViolation(repo.guard());
  repo.git("add", "README.md");
  assertPass(repo.guard());
  // Removed from the index but still on disk, so the next commit has no README.
  repo.git("rm", "-q", "--cached", "README.md");
  assertViolation(repo.guard());
});

test("guard ignores violations already on origin/main unless --all is used", (t) => {
  const repo = createRepo(t, { baseSource: VIOLATION });
  repo.write(FILE, VIOLATION + CLEAN);
  assertPass(repo.guard());
  assertViolation(repo.guard({ args: ["--all"] }));
});

test("guard --all includes untracked files", (t) => {
  const repo = createRepo(t);
  assertPass(repo.guard({ args: ["--all"] }));
  repo.write("src/new.js", VIOLATION);
  assertViolation(repo.guard({ args: ["--all"] }));
});

test("guard checks added lines that start with ++", (t) => {
  const repo = createRepo(t);
  repo.write(FILE, `${CLEAN}++counts[${VIOLATION.match(/process\S+(?=;)/)[0]}];\n`);
  assertViolation(repo.guard());
});

test("guard gives the same result from a subdirectory", (t) => {
  const repo = createRepo(t);
  repo.write(FILE, CLEAN + VIOLATION);
  assertViolation(repo.guard({ cwd: path.join(repo.dir, "src") }));
});

test("guard checks the last commit and warns when origin/main is missing", (t) => {
  const repo = createRepo(t, { withOriginMain: false });
  assert.match(repo.guard().output, /Committed changes were not checked/);
  repo.write(FILE, CLEAN + VIOLATION);
  repo.commit("violation");
  const result = repo.guard();
  assertViolation(result);
  assert.match(result.output, /only the last commit was checked/);
});

test("guard fails instead of passing when git cannot be read", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noodle-guard-nogit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [guardPath], { cwd: dir, env, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /passed/);
});
