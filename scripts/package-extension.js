#!/usr/bin/env node
/**
 * Deterministic Chrome Web Store MV3 release packager.
 *
 * Produces `dist/CollegeInsightAutofill-<version>.zip` with:
 *   - POSIX forward-slash entry paths (`manifest.json`, `icons/*`, `src/**`)
 *   - `localhost` dev/test origins stripped from packaged `manifest.json`
 *     so Chrome Web Store review only sees production host permissions
 *   - Zero `.env*`, `node_modules/`, `test/`, `docs/`, `skills/`, or `.playwright-mcp/` leaks
 *   - Built-in manifest asset integrity verification + SHA-256 receipt
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT_DIR = path.resolve(__dirname, "..");
const LOCALHOST_ORIGIN_RE = /^https?:\/\/localhost(?::\d+)?\//i;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoreManifest(rawManifest) {
  const manifest = JSON.parse(JSON.stringify(rawManifest));

  if (Array.isArray(manifest.host_permissions)) {
    manifest.host_permissions = manifest.host_permissions.filter(
      (origin) => !LOCALHOST_ORIGIN_RE.test(origin),
    );
  }

  if (Array.isArray(manifest.content_scripts)) {
    manifest.content_scripts = manifest.content_scripts
      .map((entry) => ({
        ...entry,
        matches: (entry.matches || []).filter(
          (origin) => !LOCALHOST_ORIGIN_RE.test(origin),
        ),
      }))
      .filter((entry) => entry.matches.length > 0);
  }

  return manifest;
}

function collectFilesPosix(baseDir, subDir, out = []) {
  const absDir = path.join(baseDir, subDir);
  const entries = fs
    .readdirSync(absDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const relPosix = `${subDir}/${entry.name}`.replace(/\\/g, "/");
    const absPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesPosix(baseDir, relPosix, out);
    } else if (entry.isFile()) {
      out.push({ entryName: relPosix, data: fs.readFileSync(absPath) });
    }
  }
  return out;
}

function getReferencedManifestPaths(manifest) {
  const refs = new Set();
  if (manifest.background?.service_worker) {
    refs.add(manifest.background.service_worker);
  }
  if (manifest.action?.default_popup) {
    refs.add(manifest.action.default_popup);
  }
  if (manifest.options_page) {
    refs.add(manifest.options_page);
  }
  for (const iconPath of Object.values(manifest.icons || {})) {
    refs.add(iconPath);
  }
  for (const iconPath of Object.values(manifest.action?.default_icon || {})) {
    refs.add(iconPath);
  }
  for (const cs of manifest.content_scripts || []) {
    for (const jsPath of cs.js || []) refs.add(jsPath);
    for (const cssPath of cs.css || []) refs.add(cssPath);
  }
  return [...refs];
}

function encodeZipArchive(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { entryName, data } of entries) {
    const nameBuf = Buffer.from(entryName, "utf8");
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const payload = useDeflate ? compressed : data;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5821, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5821, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function packageExtension({
  rootDir = ROOT_DIR,
  outDir = path.join(rootDir, "dist"),
} = {}) {
  const rawManifest = JSON.parse(
    fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"),
  );
  const storeManifest = buildStoreManifest(rawManifest);
  const manifestBytes = Buffer.from(
    `${JSON.stringify(storeManifest, null, 2)}\n`,
    "utf8",
  );

  const entries = [
    { entryName: "manifest.json", data: manifestBytes },
    ...collectFilesPosix(rootDir, "icons"),
    ...collectFilesPosix(rootDir, "src"),
  ];

  const entrySet = new Set(entries.map((e) => e.entryName));
  const missingRefs = getReferencedManifestPaths(storeManifest).filter(
    (ref) => !entrySet.has(ref),
  );
  if (missingRefs.length > 0) {
    throw new Error(
      `Store manifest references missing files: ${missingRefs.join(", ")}`,
    );
  }

  const zipBuffer = encodeZipArchive(entries);
  const sha256 = crypto
    .createHash("sha256")
    .update(zipBuffer)
    .digest("hex")
    .toUpperCase();

  fs.mkdirSync(outDir, { recursive: true });
  const zipName = `CollegeInsightAutofill-${storeManifest.version}.zip`;
  const zipPath = path.join(outDir, zipName);
  fs.writeFileSync(zipPath, zipBuffer);

  return {
    zipPath,
    version: storeManifest.version,
    entryNames: entries.map((e) => e.entryName),
    sizeBytes: zipBuffer.length,
    sha256,
    storeManifest,
  };
}

module.exports = {
  buildStoreManifest,
  getReferencedManifestPaths,
  encodeZipArchive,
  packageExtension,
};

if (require.main === module) {
  const result = packageExtension();
  console.log(
    `✅ Packaged ${result.entryNames.length} files -> ${result.zipPath} (${result.sizeBytes} bytes)\n   SHA-256: ${result.sha256}`,
  );
}
