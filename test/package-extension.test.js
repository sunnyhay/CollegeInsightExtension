const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  buildStoreManifest,
  packageExtension,
} = require("../scripts/package-extension");

describe("Chrome Web Store release packager", () => {
  it("strips localhost origins from packaged manifest while preserving production SPA and portal origins", () => {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "../manifest.json"), "utf8"),
    );
    const cleaned = buildStoreManifest(raw);

    expect(JSON.stringify(cleaned)).not.toMatch(/localhost/i);
    expect(cleaned.host_permissions).toContain("https://collegeinsight.ai/*");
    expect(cleaned.host_permissions).toContain("https://apply.commonapp.org/*");
    expect(cleaned.description.length).toBeLessThanOrEqual(132);
  });

  it("creates a valid deterministic ZIP with POSIX paths and zero dev/secret file leaks", () => {
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "ci-ext-pkg-"));
    try {
      const res = packageExtension({ outDir: tmpOut });
      expect(fs.existsSync(res.zipPath)).toBe(true);
      expect(res.sizeBytes).toBeGreaterThan(5000);
      expect(res.sha256).toMatch(/^[0-9A-F]{64}$/);

      // ZIP magic bytes: local header PK\x03\x04, central directory PK\x01\x02, EOCD PK\x05\x06
      const buf = fs.readFileSync(res.zipPath);
      expect(buf.slice(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(
        true,
      );
      expect(buf.slice(-22, -18).equals(Buffer.from([0x50, 0x4b, 0x05, 0x06]))).toBe(
        true,
      );
      const cdOffset = buf.readUInt32LE(buf.length - 6);
      expect(
        buf.slice(cdOffset, cdOffset + 4).equals(Buffer.from([0x50, 0x4b, 0x01, 0x02])),
      ).toBe(true);

      // POSIX-only paths and strict allowlist
      expect(res.entryNames).toContain("manifest.json");
      expect(res.entryNames).toContain("icons/icon-128.png");
      expect(res.entryNames).toContain("src/background/service-worker.js");
      expect(res.entryNames.some((n) => n.includes("\\"))).toBe(false);
      expect(
        res.entryNames.some((n) =>
          /^(?:\.env|node_modules|test|docs|skills|scripts|\.playwright)/i.test(
            n,
          ),
        ),
      ).toBe(false);
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });
});
