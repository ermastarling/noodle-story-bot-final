#!/usr/bin/env node
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";

const args = new Set(process.argv.slice(2));
const scanAll = args.has("--all");

// Failures propagate on purpose: a git error must not look like "nothing to check".
function git(gitArgs, dir = cwd) {
  return execFileSync("git", gitArgs, {
    cwd: dir,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function tryGit(gitArgs) {
  try {
    return git(gitArgs).trim();
  } catch {
    return "";
  }
}

function gitPaths(gitArgs) {
  return git([...gitArgs, "-z"]).split("\0").filter(Boolean);
}

// Git reports paths relative to the repository root, so work from there.
const cwd = git(["rev-parse", "--show-toplevel"], process.cwd()).replace(/\r?\n$/, "");

function getDiffBase() {
  const mergeBase = tryGit(["merge-base", "HEAD", "origin/main"]);
  if (mergeBase) return mergeBase;

  const parent = tryGit(["rev-parse", "--verify", "--quiet", "HEAD~1"]);
  warnings.push(
    parent
      ? "No merge-base with origin/main. Of the committed changes, only the last commit was checked."
      : "No merge-base with origin/main. Committed changes were not checked."
  );
  return parent || "HEAD";
}

function parseAddedLines(diff) {
  const lines = [];
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && line.startsWith("+")) lines.push(line.slice(1));
  }
  return lines;
}

function readWorkingTree(relPath) {
  try {
    return fs.readFileSync(path.join(cwd, relPath), "utf8");
  } catch {
    return null;
  }
}

function readIndex(relPath) {
  try {
    return git(["show", `:${relPath}`]);
  } catch {
    return null;
  }
}

// One state of the files: what changed in it, and how to read a whole file as it is there.
function createSnapshot(read, diffFlags, untrackedFiles = []) {
  const extra = new Set(untrackedFiles);
  const files = scanAll
    ? gitPaths(["ls-files"])
    : gitPaths(["diff", ...diffFlags, "--name-only", "--diff-filter=ACMRTUXB", diffBase]);
  const changed = unique([...files, ...extra]);
  const changedJs = changed.filter((f) => /\.(js|mjs|cjs)$/.test(f));
  const addedByFile = new Map(changedJs.map((f) => [f, scanAll || extra.has(f)
    ? (read(f) ?? "").split("\n")
    : parseAddedLines(git(["diff", ...diffFlags, "--no-color", "--no-ext-diff", "--unified=0", diffBase, "--", f]))]));
  return { read, changed, changedJs, addedByFile };
}

// The index can differ from the working tree, and it is what gets committed. Each is checked on its own:
// an unstaged fix must not hide a staged problem, and lines of both together can look like one that is in neither.
function getSnapshots() {
  const untracked = gitPaths(["ls-files", "--others", "--exclude-standard"]);
  const snapshots = [createSnapshot(readWorkingTree, [], untracked)];
  if (!scanAll && gitPaths(["diff", "--name-only"]).length) snapshots.push(createSnapshot(readIndex, ["--cached"]));
  return snapshots;
}

function unique(arr) {
  return [...new Set(arr)].sort();
}

const errors = [];
const warnings = [];
const diffBase = scanAll ? null : getDiffBase();
const snapshots = getSnapshots();
const changed = unique(snapshots.flatMap((snapshot) => snapshot.changed));
const changedJs = unique(snapshots.flatMap((snapshot) => snapshot.changedJs));
const scope = scanAll
  ? "full content of all tracked and untracked files"
  : `committed, staged, unstaged and untracked changes since ${diffBase.slice(0, 12)}`;
const summary = [
  `Scope: ${scope}.`,
  `Checked ${changedJs.length} JavaScript file(s)${scanAll || !changedJs.length ? "" : `: ${changedJs.join(", ")}`}`,
  `Skipped ${changed.length - changedJs.length} other file(s); the guard only has JavaScript rules.`
].join("\n");

function hasV2BuilderOverwritePattern(addedSource = "") {
  if (!addedSource) return false;
  const spreadBuilderPattern = /\.\.\.\s*buildComponentsV2(?:PayloadWithNoticeCards|MenuPayload|NoticeCardPayload|TextPayload)\s*\(/g;
  if (!spreadBuilderPattern.test(addedSource)) return false;

  const lines = addedSource.split("\n");
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (!/\.\.\.\s*buildComponentsV2(?:PayloadWithNoticeCards|MenuPayload|NoticeCardPayload|TextPayload)\s*\(/.test(line)) {
      continue;
    }

    for (let lookahead = idx + 1; lookahead < Math.min(lines.length, idx + 45); lookahead += 1) {
      const next = lines[lookahead];
      if (/^\s*components\s*:/.test(next)) {
        return true;
      }
      if (/^\s*}\s*;?\s*$/.test(next)) {
        break;
      }
    }
  }

  return false;
}

function hasChannelTypeCoercionRisk(addedSource = "") {
  if (!addedSource) return false;
  const lines = addedSource.split("\n");
  for (const line of lines) {
    const numericVoiceCheck = /Number\([^)]*type[^)]*\)\s*===\s*[A-Z0-9_]*VOICE[A-Z0-9_]*/.test(line);
    if (!numericVoiceCheck) continue;

    const hasCompatibilitySignal = /GUILD_VOICE|isGuildVoiceCounterChannelType|toUpperCase\(\)/.test(addedSource);
    if (!hasCompatibilitySignal) {
      return true;
    }
  }
  return false;
}

function extractFunctionBody(source = "", functionName = "") {
  const startPattern = new RegExp(`function\\s+${functionName}\\s*\\([^)]*\\)\\s*{`);
  const match = startPattern.exec(source);
  if (!match) return "";

  const start = match.index + match[0].length;
  let depth = 1;
  for (let idx = start; idx < source.length; idx += 1) {
    const ch = source[idx];
    if (ch === "{") depth += 1;
    if (ch === "}") depth -= 1;
    if (depth === 0) {
      return source.slice(start, idx);
    }
  }

  return "";
}

function hasConversionShortCircuitRegression(fileContent = "") {
  const body = extractFunctionBody(fileContent, "convertPayloadToComponentsV2");
  if (!body) return false;
  if (!/buildComponentsV2PayloadWithNoticeCards\s*\(/.test(body)) return false;
  return !/isComponentsV2Payload\s*\(\s*payload\s*\)/.test(body);
}

function getBannedEmbedRuntimePatternMatches(addedSource = "") {
  if (!addedSource) return [];

  const checks = [
    {
      pattern: /\bpayload\s*\.\s*embeds\b/,
      reason: "payload.embeds usage in runtime conversion paths"
    },
    {
      pattern: /\bcomposeV2FromLegacyEmbeds\b/,
      reason: "composeV2FromLegacyEmbeds"
    },
    {
      pattern: /\bbuildLegacyEmbedsV2Payload\b/,
      reason: "buildLegacyEmbedsV2Payload"
    },
    {
      pattern: /\bMessageEmbed\b|\bEmbedBuilder\b/,
      reason: "MessageEmbed/EmbedBuilder construction in command flows"
    },
    {
      pattern: /\bcreateCard\s*\(/,
      reason: "runtime createCard construction in command flows"
    }
  ];

  const matches = [];
  for (const check of checks) {
    if (check.pattern.test(addedSource)) {
      matches.push(check.reason);
    }
  }
  return unique(matches);
}

if (!changed.length) {
  warnings.push("No changed files detected. Run with --all to scan entire repository.");
}

function checkSnapshot({ read, changedJs, addedByFile }) {
  // 1) Env var docs check (recurring PR feedback in #91/#93/#94).
  const envVarPattern = /process\.env\.([A-Z][A-Z0-9_]+)/g;
  const envVarBracketPattern = /process\.env\[("|')([A-Z][A-Z0-9_]+)\1\]/g;
  const helperEnvVarPattern = /\b(?:parseNumberEnv|parseStringEnv|parseBooleanEnv|readEnv|getEnv|[A-Za-z0-9_]*Env)\(\s*("|')([A-Z][A-Z0-9_]+)\1/g;
  const codeEnvVars = new Set();
  for (const file of changedJs) {
    const added = addedByFile.get(file) || [];
    const joined = added.join("\n");
    for (const match of joined.matchAll(envVarPattern)) {
      const name = match[1];
      if (name.startsWith("NOODLE_")) codeEnvVars.add(name);
    }
    for (const match of joined.matchAll(envVarBracketPattern)) {
      const name = match[2];
      if (name.startsWith("NOODLE_")) codeEnvVars.add(name);
    }
    for (const match of joined.matchAll(helperEnvVarPattern)) {
      const name = match[2];
      if (name.startsWith("NOODLE_")) codeEnvVars.add(name);
    }
  }

  const readme = read("README.md") || "";
  const undocumentedEnv = unique([...codeEnvVars].filter((name) => !readme.includes(name)));
  if (undocumentedEnv.length) {
    errors.push(
      `README.md is missing env var docs: ${undocumentedEnv.join(", ")}`
    );
  }

  // 2) Stream safety checks (recurring PR feedback in #92/#94).
  for (const file of changedJs) {
    const content = read(file);
    if (!content) continue;
    const added = addedByFile.get(file) || [];
    const addedJoined = added.join("\n");

    const streamDecls = [...addedJoined.matchAll(/(?:const|let)?\s*(\w+)\s*=\s*fs\.createWriteStream\(/g)];
    for (const m of streamDecls) {
      const varName = m[1];
      const hasErrorListener = new RegExp(`${varName}\\.on\\(("|')error\\1`).test(content);
      if (!hasErrorListener) {
        errors.push(`${file}: ${varName} is missing an error listener.`);
      }

      const writes = new RegExp(`${varName}\\.write\\(`).test(content);
      if (writes) {
        const hasBackpressureHandling =
          new RegExp(`${varName}\\.on\\(("|')drain\\1`).test(content) ||
          /writableNeedDrain/.test(content) ||
          /needsDrain/.test(content);
        if (!hasBackpressureHandling) {
          errors.push(`${file}: ${varName}.write(...) has no visible backpressure handling.`);
        }
      }
    }
  }

  // 3) Large-window analyzer safety check (recurring PR feedback in #94).
  for (const file of changedJs.filter((f) => f.startsWith("scripts/"))) {
    const added = addedByFile.get(file) || [];
    const joined = added.join("\n");
    const spreadMinMax = [...joined.matchAll(/Math\.(min|max)\(\s*\.\.\.[^)]+\)/g)].map((m) => m[0]);
    if (spreadMinMax.length) {
      errors.push(
        `${file}: avoid spread with Math.min/Math.max on dynamic arrays (${unique(spreadMinMax).join(" | ")}).`
      );
    }
  }

  // 4) Components V2 contract safety check (PR #169 regression class).
  for (const file of changedJs) {
    const added = addedByFile.get(file) || [];
    const joined = added.join("\n");
    if (!joined) continue;
    if (!hasV2BuilderOverwritePattern(joined)) continue;
    errors.push(
      `${file}: avoid overwriting components after spreading a buildComponentsV2* payload. Compose action rows into mainComponents/notices before building the V2 payload.`
    );
  }

  // 5) Channel-type compatibility safety check (mixed string/numeric runtime support).
  for (const file of changedJs) {
    const added = addedByFile.get(file) || [];
    const joined = added.join("\n");
    if (!joined) continue;
    if (!hasChannelTypeCoercionRisk(joined)) continue;
    errors.push(
      `${file}: numeric-only voice channel type checks detected. Include string/numeric compatibility handling (for example via a shared helper).`
    );
  }

  // 6) Conversion-helper short-circuit safety check (avoid re-wrapping prebuilt V2 payloads).
  for (const file of changedJs.filter((f) => f.startsWith("src/commands/") && f.endsWith(".js"))) {
    const added = addedByFile.get(file) || [];
    const joined = added.join("\n");
    if (!joined.includes("convertPayloadToComponentsV2")) continue;

    const content = read(file) || "";
    if (!hasConversionShortCircuitRegression(content)) continue;
    errors.push(
      `${file}: convertPayloadToComponentsV2 must short-circuit prebuilt Components V2 payloads via isComponentsV2Payload(payload).`
    );
  }

  // 7) No-embed runtime invariant (ban reintroducing legacy embed/runtime patterns in src code).
  for (const file of changedJs.filter((f) => f.startsWith("src/") && f.endsWith(".js"))) {
    const added = addedByFile.get(file) || [];
    const joined = added.join("\n");
    if (!joined) continue;

    const bannedMatches = getBannedEmbedRuntimePatternMatches(joined);
    if (bannedMatches.length === 0) continue;

    errors.push(
      `${file}: banned embed runtime pattern(s) added: ${bannedMatches.join(", ")}. Use Components V2 native mainComponents/notices payload contracts instead.`
    );
  }
}

for (const snapshot of snapshots) checkSnapshot(snapshot);

if (warnings.length) {
  process.stdout.write(`Pre-review warnings:\n- ${warnings.join("\n- ")}\n`);
}

if (errors.length) {
  process.stderr.write("Pre-review guard failed.\n");
  process.stderr.write(`${summary}\n`);
  process.stderr.write(`- ${unique(errors).join("\n- ")}\n`);
  if (!scanAll) {
    process.stderr.write("Staged content is checked too, so stage your fixes before rerunning.\n");
  }
  process.exit(1);
}

process.stdout.write(`Pre-review guard passed.\n${summary}\n`);
