/**
 * Private KYC document storage helpers (not publicly served).
 */
const fs = require("fs");
const path = require("path");
const { uid } = require("uid");

const PRIVATE_KYC_DIR = path.resolve(process.cwd(), "private", "partner-kyc");
const LEGACY_KYC_DIR = path.resolve(process.cwd(), "uploads", "partner-kyc");

const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".pdf"]);
const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

function ensurePrivateKycDir() {
  if (!fs.existsSync(PRIVATE_KYC_DIR)) {
    fs.mkdirSync(PRIVATE_KYC_DIR, { recursive: true });
  }
}

function normalizeExt(originalName = "", mime = "") {
  let ext = path.extname(String(originalName || "")).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    if (mime === "application/pdf") ext = ".pdf";
    else if (mime === "image/png") ext = ".png";
    else if (mime === "image/webp") ext = ".webp";
    else if (mime === "image/jpeg" || mime === "image/jpg") ext = ".jpg";
    else ext = "";
  }
  if (ext === ".jpeg") ext = ".jpg";
  return ext;
}

function isAllowedUploadMeta(originalName, mime) {
  const ext = path.extname(String(originalName || "")).toLowerCase();
  const mimeOk = ALLOWED_MIME.has(String(mime || "").toLowerCase());
  const extOk = ALLOWED_EXT.has(ext) || ALLOWED_EXT.has(ext === ".jpeg" ? ".jpg" : ext);
  return mimeOk && extOk;
}

/** Read magic bytes from disk; returns normalized type or null. */
function detectFileKind(filePath) {
  try {
    const fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(16);
    const n = fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    if (n < 4) return null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      return "png";
    }
    if (
      buf.toString("ascii", 0, 4) === "RIFF" &&
      buf.toString("ascii", 8, 12) === "WEBP"
    ) {
      return "webp";
    }
    if (buf.toString("ascii", 0, 4) === "%PDF") return "pdf";
    return null;
  } catch {
    return null;
  }
}

function kindMatchesMeta(kind, originalName, mime) {
  if (!kind) return false;
  const ext = path.extname(String(originalName || "")).toLowerCase();
  const m = String(mime || "").toLowerCase();
  if (kind === "jpeg") {
    return (
      [".jpg", ".jpeg"].includes(ext) &&
      (m === "image/jpeg" || m === "image/jpg")
    );
  }
  if (kind === "png") return ext === ".png" && m === "image/png";
  if (kind === "webp") return ext === ".webp" && m === "image/webp";
  if (kind === "pdf") return ext === ".pdf" && m === "application/pdf";
  return false;
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    /* ignore */
  }
}

/** Basename-only; reject traversal. */
function safeBasename(name) {
  const base = path.basename(String(name || "").replace(/\\/g, "/"));
  if (!base || base === "." || base === "..") return null;
  if (base.includes("\0")) return null;
  if (!/^[a-zA-Z0-9._-]+$/.test(base)) return null;
  return base;
}

function buildStoredFilename(partnerId, originalName, mime) {
  const ext = normalizeExt(originalName, mime) || ".bin";
  if (!ALLOWED_EXT.has(ext) && ext !== ".jpg") {
    return null;
  }
  const who = String(partnerId || "partner").replace(/[^0-9]/g, "").slice(0, 12) || "0";
  return `tp-${who}-${uid(8)}${ext === ".jpeg" ? ".jpg" : ext}`;
}

/**
 * Resolve an on-disk path for a stored KYC file.
 * Accepts metadata url or storedName; only allows files under private or legacy KYC dirs.
 */
function filenameCandidateFromDoc(doc) {
  if (!doc || typeof doc !== "object") return "";
  if (doc.storedName) return String(doc.storedName);
  const url = String(doc.url || "").split("?")[0];
  if (!url) return "";
  // Authenticated API paths are not on-disk names (…/kyc-docs/:id/file)
  if (/\/kyc-docs\//i.test(url)) return "";
  // Legacy public or private storage URLs → basename only
  if (
    /\/uploads\/partner-kyc\//i.test(url) ||
    /\/private\/partner-kyc\//i.test(url)
  ) {
    return path.basename(url);
  }
  // Older absolute/relative paths that still end with a filename
  const base = path.basename(url);
  return base && base !== "file" ? base : "";
}

function resolveKycDiskPath(doc) {
  if (!doc || typeof doc !== "object") return null;
  const candidate = filenameCandidateFromDoc(doc);
  const base = safeBasename(candidate);
  if (!base) return null;

  const privatePath = path.resolve(PRIVATE_KYC_DIR, base);
  if (
    privatePath.startsWith(PRIVATE_KYC_DIR + path.sep) ||
    privatePath === PRIVATE_KYC_DIR
  ) {
    if (fs.existsSync(privatePath) && fs.statSync(privatePath).isFile()) {
      return privatePath;
    }
  }

  const legacyPath = path.resolve(LEGACY_KYC_DIR, base);
  if (
    legacyPath.startsWith(LEGACY_KYC_DIR + path.sep) ||
    legacyPath === LEGACY_KYC_DIR
  ) {
    if (fs.existsSync(legacyPath) && fs.statSync(legacyPath).isFile()) {
      return legacyPath;
    }
  }
  return null;
}

function contentTypeForPath(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  return "application/octet-stream";
}

/**
 * Move validated tmp file into private KYC dir with a safe generated name.
 * Returns { storedName, absolutePath, urlHint } or null.
 */
function finalizePartnerKycFile(tmpPath, partnerId, originalName, mime) {
  ensurePrivateKycDir();
  if (!tmpPath || !fs.existsSync(tmpPath)) return null;
  const kind = detectFileKind(tmpPath);
  if (!kindMatchesMeta(kind, originalName, mime)) {
    safeUnlink(tmpPath);
    return null;
  }
  const storedName = buildStoredFilename(partnerId, originalName, mime);
  if (!storedName) {
    safeUnlink(tmpPath);
    return null;
  }
  const dest = path.join(PRIVATE_KYC_DIR, storedName);
  fs.copyFileSync(tmpPath, dest);
  safeUnlink(tmpPath);
  return {
    storedName,
    absolutePath: dest,
    // Non-public placeholder kept for older clients that echo url
    url: `/private/partner-kyc/${storedName}`,
  };
}

module.exports = {
  PRIVATE_KYC_DIR,
  LEGACY_KYC_DIR,
  ALLOWED_EXT,
  ALLOWED_MIME,
  ensurePrivateKycDir,
  isAllowedUploadMeta,
  detectFileKind,
  kindMatchesMeta,
  safeUnlink,
  safeBasename,
  buildStoredFilename,
  resolveKycDiskPath,
  filenameCandidateFromDoc,
  contentTypeForPath,
  finalizePartnerKycFile,
  normalizeExt,
};
