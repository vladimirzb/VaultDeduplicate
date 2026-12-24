import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { load } from "js-yaml";
import { checkInstallers, signingArgs } from "../.github/ci/package.mjs";

const { jobs } = load(readFileSync(".github/workflows/release.yml", "utf8"));
const [stage, release] = jobs["draft-release"].steps.slice(-2);

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), "vault-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("preview builds need no secrets but partial signing credentials fail", () => {
  assert.deepEqual(signingArgs("darwin", {}), []);
  assert.throws(() => signingArgs("darwin", { CSC_LINK: "test" }), /CSC_KEY_PASSWORD/);
  assert.throws(() => signingArgs("win32", { WIN_CSC_KEY_PASSWORD: "test" }), /WIN_CSC_LINK/);
  assert.deepEqual(signingArgs("win32", { WIN_CSC_LINK: "test", WIN_CSC_KEY_PASSWORD: "test" }),
    ["-c.forceCodeSigning=true"]);
  const args = signingArgs("darwin", {
    CSC_LINK: "test", CSC_KEY_PASSWORD: "test", APPLE_ID: "test",
    APPLE_TEAM_ID: "TESTTEAM", APPLE_APP_SPECIFIC_PASSWORD: "test",
  });
  assert.ok(args.includes("-c.mac.identity=TESTTEAM") && args.includes("-c.mac.notarize=true"));
});

test("each platform needs exactly one nonempty file for every installer format", t => {
  const dir = workspace(t);
  mkdirSync(join(dir, "release"));
  const platforms = jobs.build.strategy.matrix.include;
  assert.deepEqual(platforms.map(p => p.installers), [stage.env.LINUX, stage.env.WINDOWS, stage.env.MAC]);
  for (const { installers } of platforms) {
    for (const pattern of installers.split("\n")) {
      const file = join(dir, pattern.replace("*", "demo"));
      assert.throws(() => checkInstallers(installers, dir));
      writeFileSync(file, "");
      assert.throws(() => checkInstallers(installers, dir));
      writeFileSync(file, "example");
    }
    checkInstallers(installers, dir);
  }
  writeFileSync(join(dir, "release/extra.deb"), "extra");
  assert.throws(() => checkInstallers(stage.env.LINUX, dir), /deb/);
});

// Run the actual Linux workflow commands, with no token and no GitHub requests.
const skip = process.platform !== "linux" || (!process.env.CI && spawnSync("jq", ["--version"]).status !== 0)
  ? "Release shell checks require Linux and jq" : false;

function shell(cwd, script, env) {
  return spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
    cwd, encoding: "utf8", env: { PATH: process.env.PATH, ...env },
  });
}

test("the release job stages all seven installers and four source files", { skip }, t => {
  const dir = workspace(t);
  const files = {
    "installers-Linux": ["app.flatpak", "app.deb", "app.rpm", "app.AppImage"],
    "installers-Windows": ["app-setup.exe", "app.msi"],
    "installers-macOS": ["app-macOS-universal.dmg"],
    "release-source": ["vault-deduplicate-v1.0.0-source.tar.gz", "LICENSE", "THIRD_PARTY_NOTICES.md", "THIRD_PARTY_LOCKED_COMPONENTS.tsv"],
  };
  for (const [folder, names] of Object.entries(files)) {
    const path = join(dir, "artifacts", folder);
    mkdirSync(path, { recursive: true });
    for (const name of names) writeFileSync(join(path, name), "example");
  }
  const result = shell(dir, stage.run, { ...stage.env, TAG: "v1.0.0" });
  assert.equal(result.status, 0, result.stderr);
  const sums = readFileSync(join(dir, "release-assets/SHA256SUMS.txt"), "utf8");
  assert.equal(sums.trim().split("\n").length, 11);
});

test("only a matching tag push enables a release", { skip }, t => {
  const dir = workspace(t);
  const version = "1.0.0-rc.1";
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version }));
  writeFileSync(join(dir, "package-lock.json"), JSON.stringify({ version, packages: { "": { version } } }));
  const check = (event, tag) => shell(dir, jobs.prepare.steps.find(s => s.id === "version").run, {
    GITHUB_EVENT_NAME: event, GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: tag, GITHUB_OUTPUT: "output",
  });
  assert.notEqual(check("push", "v1.0.0").status, 0);
  assert.equal(check("workflow_dispatch", "v" + version).status, 0);
  assert.equal(check("push", "v" + version).status, 0);
  assert.equal(readFileSync(join(dir, "output"), "utf8"), "tag=v" + version + "\n");
});

const mockGitHub = `
gh() {
  case "$1 $2" in
    "api --paginate") echo "$RELEASES" ;;
    "api repos/example/app/commits/refs/tags/$TAG") echo "$COMMIT" ;;
    "release create") echo "$@" ;;
    "release upload") echo "$@"; touch uploaded ;;
    "release view")
      if [[ "$*" == *"--json url"* ]]; then echo test-url
      elif [[ -f uploaded ]]; then echo "$COMPLETE"
      else echo "$PARTIAL"; fi ;;
    *) exit 2 ;;
  esac
}
`;

test("draft retries verify the tag, visibility, signing notes and asset digests", { skip }, t => {
  const dir = workspace(t);
  const hash = text => createHash("sha256").update(text).digest("hex");
  const manifest = hash("test") + "  app.deb\n";
  writeFileSync(join(dir, "SHA256SUMS.txt"), manifest);
  const assets = [{ name: "app.deb", digest: "sha256:" + hash("test") }];
  const notes = "**Windows x64** Signed\n\n**macOS (universal)** Signed";
  const draft = { tag_name: "v1.0.0-rc.1", draft: true, prerelease: true, body: notes + "\nMy notes" };
  const run = (releases, extra) => {
    rmSync(join(dir, "uploaded"), { force: true });
    return shell(dir, mockGitHub + release.run, {
      TAG: draft.tag_name, COMMIT: "abc", GITHUB_SHA: "abc", GITHUB_REPOSITORY: "example/app",
      RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: "summary", RELEASE_NOTES: notes, RELEASES: JSON.stringify(releases),
      PARTIAL: JSON.stringify({ isDraft: true, assets }),
      COMPLETE: JSON.stringify({ isDraft: true, assets: [...assets, { name: "SHA256SUMS.txt", digest: "sha256:" + hash(manifest) }] }),
      ...extra,
    });
  };
  for (const change of [{ draft: false }, { prerelease: false }, { body: notes.replace("Signed", "Unsigned") },
    { body: notes.replace("universal)** Signed", "universal)** Unsigned") }]) {
    const refused = run([{ ...draft, ...change }]);
    assert.notEqual(refused.status, 0);
    assert.equal(refused.stdout, "");
  }
  assert.notEqual(run([], { COMMIT: "moved" }).status, 0);
  assert.match(run([]).stdout, /--prerelease=true/);
  assert.match(run([], { TAG: "v1.0.0+build-test" }).stdout, /--prerelease=false/);
  const retry = run([draft]);
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(retry.stdout.trim(), "release upload v1.0.0-rc.1 --repo example/app --clobber ./SHA256SUMS.txt");
  assert.notEqual(run([draft], { COMPLETE: '{"isDraft":true,"assets":[]}' }).status, 0);
});
