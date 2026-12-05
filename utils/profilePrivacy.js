/**
 * Compliance redaction for public student profiles.
 * Under-18: minimal public card. 18+: no school/street until accepted connection.
 */

const getAgeFromDob = (dob) => {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - d.getFullYear();
  const m = today.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < d.getDate())) age -= 1;
  return age;
};

const isAcceptedConnection = (status) =>
  status === "accepted" || status === "connected" || status === true;

/**
 * @param {object} user - assembled getUser / getUserByUsername payload
 * @param {{ viewerId?: number|string|null, viewerRole?: string|null, connectionStatus?: string|null }} ctx
 */
const sanitizePublicProfile = (user, ctx = {}) => {
  if (!user) return user;
  const role = String(user.role || user?.profile?.role || "").toLowerCase();
  const viewerId = ctx.viewerId != null ? String(ctx.viewerId) : null;
  const subjectId = user.id != null ? String(user.id) : null;
  const viewerRole = String(ctx.viewerRole || "").toLowerCase();
  const isOwner = viewerId && subjectId && viewerId === subjectId;
  const isAdmin =
    viewerRole === "admin" || viewerRole === "superadmin";

  if (isOwner || isAdmin) {
    return { ...user, privacy: { mode: "full", isOwner: !!isOwner } };
  }

  if (role !== "student") {
    // Providers: still don't leak raw contact unless show_contact + connection
    // (existing FE gates contact popup; strip raw values for non-connected)
    const connected = isAcceptedConnection(ctx.connectionStatus);
    const showContact =
      connected &&
      (user.show_contact_details === true ||
        user.show_contact_details === 1 ||
        user.show_contact_details === "1");
    if (showContact) {
      return { ...user, privacy: { mode: "provider_contact", connected: true } };
    }
    const next = { ...user };
    next.email = undefined;
    next.phone = undefined;
    if (next.profile) {
      next.profile = { ...next.profile, phone: undefined };
    }
    return { ...next, privacy: { mode: "provider", connected: false } };
  }

  const dob = user?.profile?.dob || user?.dob;
  const age = getAgeFromDob(dob);
  const under18 = age !== null && age < 18;
  const connected = isAcceptedConnection(ctx.connectionStatus);

  const emailVerified = user.status === "active";
  const phoneVerified = Boolean(
    user.phone_verified ?? user?.profile?.phone_verified
  );

  if (under18 || age === null) {
    // Missing DOB treated as minor for public safety
    const first = user.first_name || user?.profile?.first_name || "";
    const city =
      user?.profile?.address?.city ||
      user?.city_name ||
      (typeof user.location === "string" ? user.location : null);
    const state =
      user?.profile?.address?.state || user?.state_name || null;
    const country =
      user?.profile?.address?.country || user?.country_name || "India";

    return {
      id: user.id,
      username: user.username,
      role: "student",
      first_name: first,
      name: first,
      avatar_url: user.avatar_url,
      last_active: user.last_active,
      is_online: user.is_online,
      createdAt: user.createdAt,
      status: user.status,
      phone_verified: phoneVerified,
      email_verified: emailVerified,
      // Frozen: never student email; parent_phone only when connected
      email: undefined,
      phone: connected ? user?.profile?.parent_phone || undefined : undefined,
      profile: {
        first_name: first,
        role: "student",
        profession: "student",
        profile_pic: user?.profile?.profile_pic,
        address: {
          city: city || undefined,
          state: state || undefined,
          country: country || undefined,
        },
        offers_teaching: false,
        father_name: connected ? user?.profile?.father_name || undefined : undefined,
        mother_name: connected ? user?.profile?.mother_name || undefined : undefined,
        parent_phone: connected
          ? user?.profile?.parent_phone || undefined
          : undefined,
      },
      stats: user.stats
        ? { profileViews: user.stats.profileViews ?? user.stats.views }
        : undefined,
      viewCount: user.viewCount,
      connectionStatus: ctx.connectionStatus || null,
      privacy: {
        mode: "minor",
        under18: true,
        allowConnect: true,
        allowMessage: true,
        contactField: "parent_phone",
      },
    };
  }

  // 18+ student — richer, but school/street only after accepted connection
  const next = { ...user };
  next.email = undefined;
  next.phone = undefined;
  next.profile = { ...(user.profile || {}) };
  next.profile.phone = undefined;
  next.profile.dob = undefined; // don't expose exact DOB publicly

  if (!connected) {
    next.profile.school = undefined;
    next.profile.board = undefined;
    next.profile.parent_phone = undefined;
    if (next.profile.address) {
      next.profile.address = {
        city: next.profile.address.city,
        state: next.profile.address.state,
        country: next.profile.address.country,
      };
    }
  }

  // Frozen student contact: never student email/phone — parent_phone only when connected
  if (connected) {
    const parentPhone = user?.profile?.parent_phone || null;
    next.profile.parent_phone = parentPhone || undefined;
    next.phone = parentPhone || undefined;
    next.email = undefined;
  }

  return {
    ...next,
    email_verified: emailVerified,
    phone_verified: phoneVerified,
    connectionStatus: ctx.connectionStatus || null,
    privacy: {
      mode: "student_adult",
      under18: false,
      connected,
      schoolVisible: connected,
      contactField: "parent_phone",
    },
  };
};

module.exports = {
  getAgeFromDob,
  sanitizePublicProfile,
  isAcceptedConnection,
};
