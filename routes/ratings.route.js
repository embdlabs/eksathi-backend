const {
  postUserRating,
  postRatingDirect,
  getProviderReviews,
} = require("../controllers/ratings.controller");
const {
  routeVerifierJwt,
  optionalRouteVerifierJwt,
} = require("../service/auth.service");

const RatingRouter = require("express").Router();

// Optional auth so superadmin JWT unlocks comment text; public gets stars only.
RatingRouter.get("/reviews/:userId", optionalRouteVerifierJwt, getProviderReviews);
RatingRouter.patch("/user", routeVerifierJwt, postUserRating);
RatingRouter.patch("/gyani", routeVerifierJwt, postRatingDirect);

module.exports = RatingRouter;
