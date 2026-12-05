const { DataTypes } = require("sequelize");
const { mysqlcon, sequelize } = require("../model/db");
const { DBMODELS } = require("../models/init-models");
const users = require("../models/users")(sequelize, DataTypes);
const messages = require("../models/messages");
const fs = require("fs");
const path = require("path");
const { assertCleanMessage } = require("../utils/chatModeration");
const { isUserInRoomId, assertUserInRooms } = require("../utils/roomMembership");
const { ensureMessagesColumns } = require("../utils/ensureMessagesColumns");

const saveMsg = async (msg) => {
  await ensureMessagesColumns();

  const messageContent = msg.message?.title
    ? `${msg.message.title}\n${msg.message.description}`
    : msg.message;
  assertCleanMessage(
    typeof messageContent === "string"
      ? messageContent
      : String(messageContent || "")
  );

  const normalizeRole = (role) => String(role || "").toLowerCase().trim();
  const senderRole = normalizeRole(msg.sender_role);
  const receiverRole = normalizeRole(msg.receiver_role);

  // Any non-institute role is a user — empty/unknown roles used to wrongly hit institutes FK
  let senderField =
    senderRole === "institute" ? "sender_institute_id" : "sender_user_id";
  let receiverField =
    receiverRole === "institute" ? "receiver_institute_id" : "receiver_user_id";

  let senderId = msg.sender;
  if (msg.sender_user_id !== undefined && msg.sender_user_id !== null) {
    senderId = msg.sender_user_id;
  } else if (
    msg.sender_institute_id !== undefined &&
    msg.sender_institute_id !== null
  ) {
    senderId = msg.sender_institute_id;
  }

  if (typeof senderId === "object" && senderId !== null) {
    console.error(
      "❌ Invalid sender ID - received object instead of number:",
      senderId
    );
    throw new Error("Invalid sender ID format");
  }

  let receiverId = msg.receiver;
  if (msg.receiver_user_id !== undefined && msg.receiver_user_id !== null) {
    receiverId = msg.receiver_user_id;
  } else if (
    msg.receiver_institute_id !== undefined &&
    msg.receiver_institute_id !== null
  ) {
    receiverId = msg.receiver_institute_id;
  }

  if (typeof receiverId === "object" && receiverId !== null) {
    console.error(
      "❌ Invalid receiver ID - received object instead of number:",
      receiverId
    );
    throw new Error("Invalid receiver ID format");
  }

  const messageData = {
    [senderField]: senderId,
    [receiverField]: receiverId,
    message: messageContent,
    room_id: msg.room,
    time_to_send: new Date(),
  };
  try {
    const savedMessage = await DBMODELS.messages.create(messageData);

    const formattedMessage = {
      id: savedMessage.id,
      message: savedMessage.message || "",
      msg: savedMessage.message || "",
      room: msg.room || savedMessage.room_id,
      room_id: savedMessage.room_id || msg.room,
      sender: senderId,
      receiver: receiverId,
      sender_user_id: senderRole !== "institute" ? senderId : null,
      sender_institute_id: senderRole === "institute" ? senderId : null,
      receiver_user_id: receiverRole !== "institute" ? receiverId : null,
      receiver_institute_id:
        receiverRole === "institute" ? receiverId : null,
      sender_role: senderRole || msg.sender_role || "teacher",
      receiver_role: receiverRole || msg.receiver_role || "student",
      time_to_send: savedMessage.time_to_send,
      createdAt: savedMessage.createdAt,
      updatedAt: savedMessage.updatedAt,
    };

    return formattedMessage;
  } catch (error) {
    console.error("Error saving message:", error);
    throw new Error("Server Error");
  }
};

const getMsg = async (roomId) => {
  console.log(`Fetching messages for roomId: ${roomId}`);
  try {
    if (!roomId) {
      throw new Error("Invalid roomId");
    }

    const roomIdStr = String(roomId);

    const messages = await DBMODELS.messages.findAll({
      where: {
        room_id: roomIdStr,
      },
      include: [
        {
          model: DBMODELS.users,
          as: "sender",
          attributes: [
            "id",
            "username",
            "role",
            "display_name",
            "first_name",
            "last_name",
            "avatar_url",
          ],
          required: false,
        },
      ],
      order: [["createdAt", "ASC"]],
    });

    const formattedMessages = messages.map((msg) => {
      const msgData = msg.toJSON ? msg.toJSON() : msg;
      // Keep `sender` as a numeric id — FE compares it to userData.id.
      // Association payload is exposed separately as sender_profile.
      const senderId =
        msgData.sender_user_id ||
        msgData.sender_institute_id ||
        msgData.sender?.id ||
        null;
      return {
        id: msgData.id,
        message: msgData.message || "",
        msg: msgData.message || "",
        room: msgData.room_id,
        room_id: msgData.room_id,
        sender_user_id: msgData.sender_user_id,
        sender_institute_id: msgData.sender_institute_id,
        receiver_user_id: msgData.receiver_user_id,
        receiver_institute_id: msgData.receiver_institute_id,
        time_to_send: msgData.time_to_send,
        createdAt: msgData.createdAt,
        updatedAt: msgData.updatedAt,
        is_read: msgData.is_read ? 1 : 0,
        sender: senderId,
        receiver:
          msgData.receiver_user_id || msgData.receiver_institute_id || null,
        sender_profile: msgData.sender || null,
      };
    });

    console.log(
      `✅ Found ${formattedMessages.length} messages for roomId ${roomIdStr}`
    );
    return formattedMessages;
  } catch (error) {
    console.error("Error fetching messages:", error);
    throw error;
  }
};

/** Authenticated: only the JWT user may fetch their own inbox index. */
const getMessagesByUserId = async (req, res) => {
  const authId = req.user?.id;
  const paramId = req.params.userId;

  if (!authId) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  if (paramId != null && String(paramId) !== String(authId)) {
    return res.status(403).json({ message: "Forbidden" });
  }

  const userId = authId;

  try {
    await ensureMessagesColumns();
    const results = await sequelize.query(
      `
            SELECT id, sender_user_id, receiver_user_id, sender_institute_id,
                   receiver_institute_id, message, room_id, time_to_send, createdAt, updatedAt,
                   COALESCE(is_read, 0) AS is_read
            FROM messages
            WHERE sender_user_id = :userId OR receiver_user_id = :userId;
        `,
      {
        replacements: { userId: userId },
        type: sequelize.QueryTypes.SELECT,
      }
    );

    return res.status(200).json(results || []);
  } catch (error) {
    console.error("Error fetching messages:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

/** Authenticated room fetch with membership check. */
const getMessagesByRoom = async (req, res) => {
  const roomId = req.params.roomId;
  const authId = req.user?.id;

  if (!roomId) {
    return res.status(400).json({ error: "Room ID is required" });
  }
  if (!authId) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  if (!isUserInRoomId(roomId, authId)) {
    return res.status(403).json({ message: "Forbidden" });
  }

  try {
    await ensureMessagesColumns();
    // Opening a room marks inbound messages as read for the JWT user
    try {
      await sequelize.query(
        `UPDATE messages SET is_read = 1
         WHERE room_id = :roomId
           AND receiver_user_id = :authId
           AND (is_read = 0 OR is_read IS NULL)`,
        {
          replacements: { roomId, authId },
          type: sequelize.QueryTypes.UPDATE,
        }
      );
    } catch (markErr) {
      // Column may be missing on older DBs — still return messages
      console.warn("mark-read skipped:", markErr?.message || markErr);
    }

    const messages = await getMsg(roomId);
    return res.json(messages);
  } catch (error) {
    console.error("Error fetching messages:", error);
    return res.status(500).json({ error: "Error fetching messages" });
  }
};

/** Delete all messages in a room — caller must be a participant. */
const deleteChatByRoom = async (req, res) => {
  const roomId = String(req.params.roomId || "").trim();
  const altRoomId = req.query.altRoomId
    ? String(req.query.altRoomId).trim()
    : null;
  const authId = req.user?.id;

  if (!roomId) {
    return res.status(400).json({ message: "Room ID is required" });
  }
  if (!authId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const rooms =
    altRoomId && altRoomId !== roomId ? [roomId, altRoomId] : [roomId];
  if (!assertUserInRooms(authId, rooms)) {
    return res.status(403).json({ message: "Forbidden" });
  }

  try {
    const [result] = await mysqlcon.promise().query(
      `DELETE FROM messages WHERE room_id IN (?)`,
      [rooms]
    );
    return res.status(200).json({
      message: "Chat deleted",
      deleted: result?.affectedRows || 0,
    });
  } catch (error) {
    console.error("deleteChatByRoom:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

/**
 * REST send — reliable fallback when socket SEND_MSG does not reach the server.
 * Auth sender from JWT; deliver realtime + notification best-effort.
 */
const sendMessageHttp = async (req, res) => {
  try {
    const senderId = req.user?.id;
    const senderRole = req.user?.role || req.body?.sender_role || "teacher";
    if (!senderId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const receiverId = req.body?.receiver ?? req.body?.receiver_user_id;
    if (!receiverId) {
      return res.status(400).json({ message: "receiver is required" });
    }

    const receiverRole =
      req.body?.receiver_role === "institute" ? "institute" : req.body?.receiver_role || "student";

    const room =
      req.body?.room ||
      (() => {
        const a = String(senderId);
        const b = String(receiverId);
        const na = Number(a);
        const nb = Number(b);
        if (Number.isFinite(na) && Number.isFinite(nb)) {
          return na <= nb ? `${a}${b}` : `${b}${a}`;
        }
        return a <= b ? `${a}${b}` : `${b}${a}`;
      })();

    const saved = await saveMsg({
      message: req.body?.message,
      sender: senderId,
      receiver: receiverId,
      sender_user_id: senderRole !== "institute" ? senderId : null,
      sender_institute_id: senderRole === "institute" ? senderId : null,
      receiver_user_id: receiverRole !== "institute" ? receiverId : null,
      receiver_institute_id: receiverRole === "institute" ? receiverId : null,
      sender_role: senderRole,
      receiver_role: receiverRole,
      room,
      time_to_send: new Date().toISOString(),
    });

    const messageToSend = {
      ...saved,
      tempId: req.body?.tempId || undefined,
    };

    // Realtime fan-out (same shape as socket SEND_MSG)
    try {
      const {
        getIO,
        emitToUserId,
        pushNotificationToUser,
      } = require("../socket");
      const io = getIO && getIO();
      if (io) {
        if (room) {
          io.to(String(room)).emit("RECEIVED_MSG", messageToSend);
        }
        if (typeof emitToUserId === "function") {
          emitToUserId(receiverId, "RECEIVED_MSG", messageToSend);
          emitToUserId(senderId, "RECEIVED_MSG", messageToSend);
          emitToUserId(senderId, "MESSAGE_SAVED", saved);
        }
      }

      try {
        const {
          createNotification,
        } = require("../service/notify");
        const { messageRoomKeys, isUserInRooms } = require("../socket");
        const openRooms = [
          ...(typeof messageRoomKeys === "function"
            ? messageRoomKeys(senderId, receiverId)
            : []),
          room ? String(room) : null,
        ].filter(Boolean);
        // Receiver already viewing this chat — no inbox notification
        if (
          typeof isUserInRooms === "function" &&
          isUserInRooms(receiverId, openRooms)
        ) {
          /* skip notify */
        } else {
          const senderName =
            [req.user?.first_name, req.user?.last_name]
              .filter(Boolean)
              .join(" ")
              .trim() ||
            req.user?.username ||
            "Someone";
          const preview = String(saved.message || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 80);
          const notifMsg = preview
            ? `${senderName}: ${preview}`
            : `${senderName} sent you a message`;
          await createNotification(
            senderRole === "institute" ? "institute" : senderRole || "teacher",
            receiverRole === "institute"
              ? "institute"
              : receiverRole || "student",
            senderId,
            receiverId,
            10,
            saved.id || null,
            notifMsg
          );
          pushNotificationToUser?.(receiverId, {
            message: notifMsg,
            notification_type: 10,
            type: 10,
            content_id: saved.id || null,
            sender_id: senderId,
            receiver_id: receiverId,
            is_read: 0,
            createdAt: new Date().toISOString(),
          });
        }
      } catch (notifErr) {
        console.error("sendMessageHttp notify:", notifErr?.message || notifErr);
      }
    } catch (rtErr) {
      console.error("sendMessageHttp realtime:", rtErr?.message || rtErr);
    }

    return res.status(200).json({ success: true, message: messageToSend });
  } catch (error) {
    console.error("sendMessageHttp:", error?.message || error);
    const status = error?.code === "ABUSIVE_LANGUAGE" ? 400 : 500;
    return res.status(status).json({
      success: false,
      message: error?.message || "Failed to send message",
    });
  }
};

module.exports = {
  saveMsg,
  getMsg,
  getMessagesByUserId,
  getMessagesByRoom,
  deleteChatByRoom,
  sendMessageHttp,
};
