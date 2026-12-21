#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { readVersion, runPnpm, checkRevision, createIsolatedTestOptions, platformBuildRequirements, sha2File, resolveArtifactFile } = require('./guard.cjs');
const { lookupPreflight } = require('./reuse-verified-checks.cjs');
const { main: verifyPackages } = require('./verify-pack-artifacts.cjs');
const root = path.resolve(__dirname, '../..');
const platforms = Object.keys(platformBuildRequirements);
// Each job uses its own checkout, generated Prisma client and fresh database.
const suites = {
  fast: [['--filter', '@ai-novel/server', 'test']],
  integration: [['--filter', '@ai-novel/server', 'test:integration']],
  // Director and workflow rendering tests consume the compiled server projections.
  client: [['--filter', '@ai-novel/server', 'build'], ['--filter', '@ai-novel/client', 'test']],
  quality: [['--filter', '@ai-novel/server', 'build'], ['--filter', '@ai-novel/server', 'test:quality']],
  desktop: [['--filter', '@ai-novel/desktop', 'build'], ['test:release-guards']],
};

function commandsFor(group) {
  if (!Object.hasOwn(suites, group)) throw new Error('Unknown preflight suite');
  return [['typecheck'], ['--filter', '@ai-novel/server', 'prisma:deploy'], ...suites[group]];
}

function receipt(group, env, head, version) {
  if (!env.GITHUB_RUN_ID || !env.GITHUB_RUN_ATTEMPT || !head || env.GITHUB_SHA !== head) throw new Error('Invalid preflight identity');
  return { group, head, version, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, commands: commandsFor(group), status: 'passed' };
}

function validateReceipts(dir, env, head, version) {
  for (const group of Object.keys(suites)) {
    const { target } = resolveArtifactFile(dir, `${group}.json`);
    if (JSON.stringify(JSON.parse(fs.readFileSync(target, 'utf8'))) !== JSON.stringify(receipt(group, env, head, version))) {
      throw new Error(`Invalid preflight receipt: ${group}`);
    }
  }
}

function manifestDigests(buildsRoot) {
  return Object.fromEntries(platforms.map(key => [key, sha2File(resolveArtifactFile(path.join(buildsRoot, key), 'build-manifest.json').target, 'sha256')]));
}

function selectSource(candidate) {
  if (!candidate) return null;
  const { run, marker, artifacts } = candidate;
  for (const key of platforms) {
    const name = `desktop-build-${key}-${run.id}-${run.run_attempt}`;
    const matches = artifacts.filter(item => item.name === name && item.expired === false && item.size_in_bytes > 0);
    if (matches.length !== 1 || !/^[a-f0-9]{64}$/.test(marker.candidateBuilds?.[key] ?? '')) return null;
  }
  return { id: String(run.id), attempt: String(run.run_attempt), digests: marker.candidateBuilds };
}

// Cross-run trust applies only to build manifests. Both upload proofs stay tied to the tag run.
function buildEvidence(env, head, version, buildsRoot, lookup = lookupPreflight) {
  const id = env.DESKTOP_BUILD_RUN_ID;
  const attempt = env.DESKTOP_BUILD_RUN_ATTEMPT;
  if (!id && !attempt) return env;
  if (id === env.GITHUB_RUN_ID && attempt === env.GITHUB_RUN_ATTEMPT) return env;
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'push' || env.GITHUB_REF !== `refs/tags/v${version}`
      || !/^[1-9]\d*$/.test(id) || !/^[1-9]\d*$/.test(attempt)) throw new Error('Invalid build source');
  const source = selectSource(lookup(root, env, head, version, id));
  if (!source || source.id !== id || source.attempt !== attempt) throw new Error('Unverified beta build source');
  const actual = manifestDigests(buildsRoot);
  for (const key of platforms) {
    if (source.digests[key] !== actual[key]) throw new Error(`Candidate manifest changed: ${key}`);
  }
  return { ...env, GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: attempt };
}

function main([mode, group], env = process.env) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const version = readVersion(root);
  const dir = path.join(root, '.tmp/preflight-suites');
  if (mode === 'plan') {
    const source = env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF === `refs/tags/v${version}`
      ? selectSource(lookupPreflight(root, env, head, version)) : null;
    fs.appendFileSync(env.GITHUB_OUTPUT, `reuse=${!!source}\nid=${source?.id ?? env.GITHUB_RUN_ID}\nattempt=${source?.attempt ?? env.GITHUB_RUN_ATTEMPT}\n`);
    return;
  }
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_ACTIONS !== 'true') throw new Error('Manual CI preflight only');
  if (mode === 'test') {
    const result = receipt(group, env, head, version);
    const options = createIsolatedTestOptions(root, env);
    for (const args of result.commands) runPnpm(args, options);
    if (execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim()) throw new Error('Tested files changed');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${group}.json`), JSON.stringify(result));
    return;
  }
  if (mode !== 'verify') throw new Error('Unknown preflight mode');
  const builds = path.join(root, '.tmp/desktop-builds');
  verifyPackages(['--builds-root', builds], env);
  checkRevision(root, { env, candidateBuilds: manifestDigests(builds), runChecks: () => validateReceipts(dir, env, head, version) });
}

module.exports = { suites, receipt, validateReceipts, selectSource, manifestDigests, buildEvidence };
if (require.main === module) main(process.argv.slice(2));
