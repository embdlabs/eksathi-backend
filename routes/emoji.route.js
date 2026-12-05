const {
  postEmojiReaction,
  getQuestionEmojis,
  deleteEmojiReaction,
  checkUserEmojiReaction,
} = require("../controllers/emoji.controller");
const {
  routeVerifierJwt,
  optionalRouteVerifierJwt,
} = require("../service/auth.service");

const EmojiRotue = require("express").Router();

EmojiRotue.post("/", routeVerifierJwt, postEmojiReaction);
EmojiRotue.get("/:id/emojis", optionalRouteVerifierJwt, getQuestionEmojis);
EmojiRotue.delete("/:id", routeVerifierJwt, deleteEmojiReaction);
EmojiRotue.get("/check-user-emoji", routeVerifierJwt, checkUserEmojiReaction);

module.exports = EmojiRotue;
