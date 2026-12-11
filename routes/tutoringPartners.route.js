const express = require("express");
const router = express.Router();
const ctrl = require("../controllers/tutoringPartners.controller");
const {
  routeVerifierJwt,
  optionalRouteVerifierJwt,
  authorizeRole,
} = require("../service/auth.service");
const {
  upload,
  ImageReduce,
  uploadPartnerDoc,
  savePartnerDoc,
} = require("../utils/upload");

// Auth (public)
router.post("/auth/signup", ctrl.signup);
router.post("/auth/signin", ctrl.signin);
router.post("/auth/send-otp", ctrl.sendOtp);
router.post("/auth/verify-otp", ctrl.verifyOtp);

// Partner self
router.get("/me", routeVerifierJwt, ctrl.getMe);
router.put(
  "/me/logo",
  routeVerifierJwt,
  upload.single("logo"),
  ImageReduce(200, "profile"),
  ctrl.uploadLogo
);
router.post(
  "/me/kyc-docs",
  routeVerifierJwt,
  uploadPartnerDoc.single("document"),
  savePartnerDoc,
  ctrl.uploadKycDocument
);
router.delete(
  "/me/kyc-docs/:docId",
  routeVerifierJwt,
  ctrl.removeKycDocument
);
router.put("/me/profile", routeVerifierJwt, ctrl.updateProfile);
router.post("/me/submit-approval", routeVerifierJwt, ctrl.submitForApproval);
router.get("/me/enquiries", routeVerifierJwt, ctrl.listEnquiries);
router.get("/me/leads", routeVerifierJwt, ctrl.listLeads);
router.get("/me/jobs", routeVerifierJwt, ctrl.listMyJobs);
router.post("/me/jobs", routeVerifierJwt, ctrl.createJob);

// Super-admin (before /:id)
router.get(
  "/admin/list",
  routeVerifierJwt,
  authorizeRole(["superadmin", "admin"]),
  ctrl.adminList
);
router.get(
  "/admin/:id",
  routeVerifierJwt,
  authorizeRole(["superadmin", "admin"]),
  ctrl.adminGet
);
router.put(
  "/admin/:id",
  routeVerifierJwt,
  authorizeRole(["superadmin"]),
  ctrl.adminUpdate
);
router.put(
  "/admin/:id/status",
  routeVerifierJwt,
  authorizeRole(["superadmin"]),
  ctrl.adminUpdateStatus
);

// Public directory
router.get("/", optionalRouteVerifierJwt, ctrl.listPublic);
router.get("/:id", optionalRouteVerifierJwt, ctrl.getPublicById);
router.post("/:id/enquire", routeVerifierJwt, ctrl.createEnquiry);

module.exports = router;
