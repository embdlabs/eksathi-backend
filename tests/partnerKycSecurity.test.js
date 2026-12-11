/**
 * Security unit tests for Tutoring Partner KYC storage helpers.
 * Run: node --test tests/partnerKycSecurity.test.js
 */
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");

const {
  isAllowedUploadMeta,
  detectFileKind,
  kindMatchesMeta,
  safeBasename,
  buildStoredFilename,
  resolveKycDiskPath,
  finalizePartnerKycFile,
  PRIVATE_KYC_DIR,
  LEGACY_KYC_DIR,
  safeUnlink,
} = require("../utils/partnerKycStorage");

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "eksathi-kyc-"));

describe("partner KYC upload meta validation", () => {
  it("rejects invalid types and oversized-name tricks", () => {
    assert.equal(isAllowedUploadMeta("x.exe", "application/pdf"), false);
    assert.equal(isAllowedUploadMeta("x.pdf", "application/x-msdownload"), false);
    assert.equal(isAllowedUploadMeta("x.pdf", "application/pdf"), true);
    assert.equal(isAllowedUploadMeta("x.JPG", "image/jpeg"), true);
    assert.equal(isAllowedUploadMeta("x.webp", "image/webp"), true);
  });

  it("builds safe generated filenames without path segments", () => {
    const name = buildStoredFilename(42, "PAN Card.pdf", "application/pdf");
    assert.match(name, /^tp-42-[a-zA-Z0-9]+\.pdf$/);
    assert.equal(path.basename(name), name);
  });
});

describe("magic-byte validation", () => {
  it("detects PDF/JPEG/PNG signatures and rejects mismatch", () => {
    const pdf = path.join(tmpRoot, "a.pdf");
    fs.writeFileSync(pdf, Buffer.from("%PDF-1.4\n%demo"));
    assert.equal(detectFileKind(pdf), "pdf");
    assert.equal(kindMatchesMeta("pdf", "a.pdf", "application/pdf"), true);
    assert.equal(kindMatchesMeta("pdf", "a.jpg", "image/jpeg"), false);

    const jpg = path.join(tmpRoot, "b.jpg");
    fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]));
    assert.equal(detectFileKind(jpg), "jpeg");

    const bad = path.join(tmpRoot, "c.pdf");
    fs.writeFileSync(bad, Buffer.from("not-a-pdf"));
    assert.equal(detectFileKind(bad), null);
  });
});

describe("path traversal guards", () => {
  it("safeBasename rejects traversal", () => {
    assert.equal(safeBasename("../etc/passwd"), "passwd");
    assert.equal(safeBasename("..\\..\\secret.pdf"), "secret.pdf");
    assert.equal(safeBasename(""), null);
    assert.equal(safeBasename("ok-file_1.pdf"), "ok-file_1.pdf");
    assert.equal(safeBasename("has space.pdf"), null);
  });

  it("resolveKycDiskPath ignores absolute/foreign paths via basename only", () => {
    assert.equal(
      resolveKycDiskPath({
        url: "/uploads/partner-kyc/../../etc/passwd",
        storedName: null,
      }),
      null
    );
  });
});

describe("finalize + orphan cleanup", () => {
  it("rejects mismatched content and removes tmp file", () => {
    const tmp = path.join(tmpRoot, "orphan.bin");
    fs.writeFileSync(tmp, Buffer.from("hello"));
    const result = finalizePartnerKycFile(
      tmp,
      7,
      "doc.pdf",
      "application/pdf"
    );
    assert.equal(result, null);
    assert.equal(fs.existsSync(tmp), false);
  });

  it("stores valid PDF under private dir (not public uploads)", () => {
    const tmp = path.join(tmpRoot, "good.pdf");
    fs.writeFileSync(tmp, Buffer.from("%PDF-1.7\ntest"));
    const result = finalizePartnerKycFile(
      tmp,
      7,
      "reg.pdf",
      "application/pdf"
    );
    assert.ok(result);
    assert.ok(result.absolutePath.startsWith(PRIVATE_KYC_DIR));
    assert.equal(result.absolutePath.includes(`${path.sep}uploads${path.sep}`), false);
    assert.ok(fs.existsSync(result.absolutePath));
    assert.equal(fs.existsSync(tmp), false);
    safeUnlink(result.absolutePath);
  });
});

describe("public path expectations", () => {
  it("legacy and private roots are distinct", () => {
    assert.notEqual(PRIVATE_KYC_DIR, LEGACY_KYC_DIR);
    assert.match(PRIVATE_KYC_DIR.replace(/\\/g, "/"), /\/private\/partner-kyc$/);
    assert.match(LEGACY_KYC_DIR.replace(/\\/g, "/"), /\/uploads\/partner-kyc$/);
  });
});

after(() => {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});
