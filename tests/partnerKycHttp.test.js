/**
 * HTTP-level KYC access tests (no DB): public block + auth gate shape.
 * Run: node --test tests/partnerKycHttp.test.js
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const express = require("express");
const path = require("path");
const fs = require("fs");
const os = require("os");

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function request(port, method, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: urlPath,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

describe("public KYC path is blocked while profile uploads remain public", () => {
  let server;
  let port;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "eksathi-static-"));
  const uploads = path.join(root, "uploads");
  const kyc = path.join(uploads, "partner-kyc");
  const profile = path.join(uploads, "profile");

  it("setup static app", async () => {
    fs.mkdirSync(kyc, { recursive: true });
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(kyc, "secret.pdf"), "%PDF-secret");
    fs.writeFileSync(path.join(profile, "logo.png"), "png-bytes");

    const app = express();
    app.use("/uploads/partner-kyc", (req, res) => {
      res.status(404).json({ message: "Not found" });
    });
    app.use("/private", (req, res) => {
      res.status(404).json({ message: "Not found" });
    });
    app.use("/uploads", express.static(uploads));

    // Auth download stub: only owner/admin
    app.get("/app/tutoring-partners/me/kyc-docs/:docId/file", (req, res) => {
      if (!req.headers.authorization) {
        return res.status(401).json({ message: "Unauthorized Access" });
      }
      if (req.headers["x-role"] === "tutoring_partner" && req.headers["x-user-id"] === "1") {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Disposition", 'attachment; filename="doc.pdf"');
        return res.status(200).send("%PDF-ok");
      }
      if (["admin", "superadmin"].includes(req.headers["x-role"])) {
        return res.status(200).send("%PDF-admin");
      }
      return res.status(403).json({ message: "Forbidden" });
    });

    ({ server, port } = await listen(app));
  });

  it("unauthenticated public /uploads/partner-kyc is blocked", async () => {
    const res = await request(port, "GET", "/uploads/partner-kyc/secret.pdf");
    assert.equal(res.status, 404);
    assert.doesNotMatch(res.body, /PDF-secret/);
  });

  it("path traversal via partner-kyc prefix is still blocked", async () => {
    const res = await request(
      port,
      "GET",
      "/uploads/partner-kyc/../profile/logo.png"
    );
    // Express normalizes; either blocked 404 on partner-kyc mount or must not leak KYC
    assert.notEqual(res.status, 200);
  });

  it("public profile uploads still work", async () => {
    const res = await request(port, "GET", "/uploads/profile/logo.png");
    assert.equal(res.status, 200);
    assert.match(res.body, /png-bytes/);
  });

  it("unauthenticated download API returns 401", async () => {
    const res = await request(
      port,
      "GET",
      "/app/tutoring-partners/me/kyc-docs/doc_1/file"
    );
    assert.equal(res.status, 401);
  });

  it("owner can download own document", async () => {
    const res = await request(
      port,
      "GET",
      "/app/tutoring-partners/me/kyc-docs/doc_1/file",
      {
        authorization: "Bearer test",
        "x-role": "tutoring_partner",
        "x-user-id": "1",
      }
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers["x-content-type-options"], "nosniff");
    assert.match(String(res.headers["content-disposition"] || ""), /attachment/);
  });

  it("another partner role without matching id is forbidden", async () => {
    const res = await request(
      port,
      "GET",
      "/app/tutoring-partners/me/kyc-docs/doc_1/file",
      {
        authorization: "Bearer test",
        "x-role": "tutoring_partner",
        "x-user-id": "999",
      }
    );
    assert.equal(res.status, 403);
  });

  it("admin can download", async () => {
    const res = await request(
      port,
      "GET",
      "/app/tutoring-partners/me/kyc-docs/doc_1/file",
      {
        authorization: "Bearer test",
        "x-role": "admin",
        "x-user-id": "2",
      }
    );
    assert.equal(res.status, 200);
  });

  after(() => {
    if (server) server.close();
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });
});
