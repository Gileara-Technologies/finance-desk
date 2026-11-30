// Release helpers. changelog.json is the one source for what changed; this turns it into
// the GitHub release notes and the updater feed, and refuses a tag that does not match.
//
//   node scripts/release.mjs check 0.8.0            versions and changelog agree with the tag
//   node scripts/release.mjs notes 0.8.0            release notes (Markdown) on stdout
//   node scripts/release.mjs updater 0.8.0 <sigdir> <owner/repo> <notes.md>   latest.json on stdout
//
// The update dialog in the app shows the notes down to the "## Download" heading.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const desktop = `${root}apps/desktop/`;

// The same rules the app uses (apps/desktop/ui/logic.js sets globalThis.DeskLogic).
await import(new URL("../apps/desktop/ui/logic.js", import.meta.url).href);
const logic = globalThis.DeskLogic;

export function readChangelog() {
  return JSON.parse(readFileSync(`${desktop}ui/changelog.json`, "utf8"));
}

/** The version written in each place that must agree. */
export function versions() {
  const cargo = /^version\s*=\s*"([^"]+)"/m.exec(readFileSync(`${desktop}src-tauri/Cargo.toml`, "utf8"));
  const lock = /\[\[package\]\]\r?\nname = "finance-desk"\r?\nversion = "([^"]+)"/.exec(readFileSync(`${desktop}src-tauri/Cargo.lock`, "utf8"));
  return {
    "apps/desktop/package.json": JSON.parse(readFileSync(`${desktop}package.json`, "utf8")).version,
    "apps/desktop/src-tauri/tauri.conf.json": JSON.parse(readFileSync(`${desktop}src-tauri/tauri.conf.json`, "utf8")).version,
    "apps/desktop/src-tauri/Cargo.toml": cargo ? cargo[1] : "",
    "apps/desktop/src-tauri/Cargo.lock": lock ? lock[1] : "",
  };
}

/** Sentences describing what is wrong with releasing `version` now. Empty when it is ready. */
export function releaseProblems(version, notes = readChangelog(), found = versions()) {
  const problems = [];
  if (!/^\d+\.\d+\.\d+$/.test(version)) problems.push(`The tag must be vX.Y.Z; got v${version}.`);
  for (const [file, value] of Object.entries(found)) {
    if (value !== version) problems.push(`${file} says ${value || "nothing"}, but the tag is v${version}.`);
  }
  return problems.concat(logic.changelogProblems(notes, version));
}

/** File names the build produces for a version, by system. */
export function downloads(version) {
  return [
    ["Windows 10 and 11", `Centra_${version}_x64-setup.exe`],
    ["macOS 11 or later (Apple silicon and Intel)", `Centra_${version}_universal.dmg`],
    ["Ubuntu, Debian, Linux Mint, Pop!_OS, elementary", `Centra_${version}_amd64.deb`],
    ["Fedora, RHEL, Rocky, openSUSE", `Centra-${version}-1.x86_64.rpm`],
    ["Arch, Manjaro, EndeavourOS, and any other Linux", `Centra_${version}_amd64.AppImage`],
  ];
}

/** GitHub release notes for one version, from the changelog. */
export function releaseNotes(version, notes = readChangelog()) {
  const release = notes.find((r) => r.version === version);
  if (!release) throw new Error(`changelog.json has no entry for ${version}`);
  const lines = [`## ${release.title || `Centra ${version}`}`, "", `Released ${release.date}.`, ""];
  for (const group of logic.groupItems(release)) {
    lines.push(`### ${group.label}`, ...group.items.map((item) => `- ${item.text}`), "");
  }
  lines.push(
    "## Download",
    "",
    "Installed copies update themselves. Download only for a first install.",
    "",
    "| System | File |",
    "| --- | --- |",
    ...downloads(version).map(([system, file]) => `| ${system} | \`${file}\` |`),
    "",
    "**In a browser:** open https://centra.gileara.org. Nothing to install.",
    "",
    "**macOS:** the app is not yet notarised by Apple. The first time, open Centra, then go to System Settings → Privacy & Security and click Open Anyway.",
    "",
    "**Arch Linux:** use the AppImage, or build a native package with the attached `PKGBUILD` (`makepkg -si`).",
    "",
    "**Linux sign-in:** Centra keeps the session in GNOME Keyring or KWallet when one is running, and otherwise in a file only you can read.",
    "",
  );
  return lines.join("\n");
}

/**
 * The updater feed (latest.json) from the release's signature files. Each signed installer
 * gets the plain platform key and the installer-specific key the updater looks for first.
 * The universal macOS app serves both Apple silicon and Intel.
 */
export function updaterJson(version, sigs, repo, notes, date = new Date().toISOString()) {
  const url = (asset) => `https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(asset)}`;
  const platforms = {};
  const add = (keys, asset, signature) => {
    for (const key of keys) platforms[key] = { signature: signature.trim(), url: url(asset) };
  };
  for (const [sigFile, signature] of Object.entries(sigs)) {
    const asset = sigFile.replace(/\.sig$/, "");
    if (/-setup\.exe$/i.test(asset)) add(["windows-x86_64", "windows-x86_64-nsis"], asset, signature);
    else if (/\.app\.tar\.gz$/i.test(asset)) add(["darwin-aarch64", "darwin-x86_64", "darwin-aarch64-app", "darwin-x86_64-app"], asset, signature);
    else if (/\.AppImage$/i.test(asset)) add(["linux-x86_64", "linux-x86_64-appimage"], asset, signature);
    else if (/\.deb$/i.test(asset)) add(["linux-x86_64-deb"], asset, signature);
    else if (/\.rpm$/i.test(asset)) add(["linux-x86_64-rpm"], asset, signature);
  }
  for (const needed of ["windows-x86_64", "darwin-aarch64", "linux-x86_64"]) {
    if (!platforms[needed]) throw new Error(`No signed update for ${needed}. The build for that system did not upload a .sig file.`);
  }
  return { version, notes, pub_date: date, platforms };
}

function main(argv) {
  const [command, version, ...rest] = argv;
  if (command === "check") {
    const problems = releaseProblems(version);
    if (problems.length) {
      console.error(`Not ready to release v${version}:\n- ${problems.join("\n- ")}`);
      process.exit(1);
    }
    console.log(`v${version} is ready: versions agree and the changelog is in order.`);
  } else if (command === "notes") {
    process.stdout.write(releaseNotes(version));
  } else if (command === "updater") {
    const [dir, repo, notesFile] = rest;
    const sigs = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith(".sig")).map((f) => [f, readFileSync(`${dir}/${f}`, "utf8")]));
    process.stdout.write(JSON.stringify(updaterJson(version, sigs, repo, readFileSync(notesFile, "utf8")), null, 2) + "\n");
  } else {
    console.error("Usage: node scripts/release.mjs check|notes|updater <version> ...");
    process.exit(2);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
