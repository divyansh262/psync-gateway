#!/usr/bin/env node
// Dependency-free lint: syntax-check every project JS file and run a few
// style/safety rules the codebase cares about. Exits non-zero on failure.
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const TARGETS = ["src", "tests", "simulator", "scripts", "migrations"];
const SKIP_DIRS = new Set(["node_modules", "coverage", ".git", "test-results", "pgdata"]);
const errors = [];
const warnings = [];

async function walk(dir, out = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      await walk(join(dir, e.name), out);
    } else if (e.name.endsWith(".js")) {
      out.push(join(dir, e.name));
    }
  }
  return out;
}

function rel(p) {
  return relative(root, p) || p;
}

const files = [];
for (const t of TARGETS) await walk(join(root, t), files);

if (files.length === 0) {
  console.error("lint: no JS files found");
  process.exit(1);
}

for (const file of files) {
  const r = rel(file);
  // This file contains the rule patterns themselves; skip meta-checks on it.
  const isSelf = r === "scripts/lint.js";
  // CLI entry points print to stdout by design.
  const allowConsole =
    r.startsWith("simulator/") ||
    r.startsWith("scripts/") ||
    r.startsWith("tests/") ||
    r.endsWith("-cli.js");

  // 1. Syntax check via node --check.
  const check = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (check.status !== 0) {
    errors.push(`${r}: syntax error\n${(check.stderr || "").trim()}`);
    continue;
  }

  const src = await readFile(file, "utf8");
  const lines = src.split("\n");
  const debuggerRe = new RegExp("\\b" + "debugger" + "\\b");
  const markerRe = new RegExp("\\b(" + ["TODO", "FIXME", "XXX", "HACK"].join("|") + ")\\b");

  lines.forEach((line, i) => {
    const at = `${r}:${i + 1}`;

    // 2. No leftover debugging.
    if (!isSelf && debuggerRe.test(line)) errors.push(`${at}: debugger statement`);

    // 3. No console.* in library code (CLIs, simulator, scripts, tests may log).
    if (!allowConsole && /\bconsole\.(log|debug|dir|trace)\s*\(/.test(line)) {
      errors.push(`${at}: use the pino logger, not console.*`);
    }

    // 4. No trailing whitespace.
    if (/[ \t]+$/.test(line)) warnings.push(`${at}: trailing whitespace`);

    // 5. No tab/space mix at line start (tabs are fine only in Caddyfile, not JS).
    if (/^\t+ /.test(line) || /^ +\t/.test(line)) {
      warnings.push(`${at}: mixed tab/space indentation`);
    }
  });

  // 6. Files must end with a newline.
  if (src.length > 0 && !src.endsWith("\n")) {
    warnings.push(`${r}: missing trailing newline`);
  }

  // 7. No TODO/FIXME markers left behind.
  if (!isSelf) {
    lines.forEach((line, i) => {
      const m = line.match(markerRe);
      if (m) warnings.push(`${r}:${i + 1}: leftover ${m[1]} marker`);
    });
  }
}

for (const w of warnings) console.warn(`warn  ${w}`);
for (const e of errors) console.error(`error ${e}`);

console.log(`lint: ${files.length} files, ${errors.length} errors, ${warnings.length} warnings`);
process.exit(errors.length > 0 ? 1 : 0);
