// Social server permissions (a bitfield per role and per channel overwrite).
// These are completely separate from website admin permissions.
export const P = {
  VIEW_CHANNEL: 1 << 0,
  SEND_MESSAGES: 1 << 1,
  READ_HISTORY: 1 << 2,
  ATTACH_FILES: 1 << 3,
  ADD_REACTIONS: 1 << 4,
  MENTION_EVERYONE: 1 << 5,
  MANAGE_MESSAGES: 1 << 6,
  CREATE_INVITE: 1 << 7,
  CHANGE_NICKNAME: 1 << 8,
  MANAGE_NICKNAMES: 1 << 9,
  KICK_MEMBERS: 1 << 10,
  BAN_MEMBERS: 1 << 11,
  MANAGE_CHANNELS: 1 << 12,
  MANAGE_ROLES: 1 << 13,
  MANAGE_SERVER: 1 << 14,
  ADMINISTRATOR: 1 << 15,
  CONNECT: 1 << 16,
  SPEAK: 1 << 17,
  MUTE_MEMBERS: 1 << 18,
};
export const ALL = Object.values(P).reduce((a, b) => a | b, 0);
export const DEFAULT_EVERYONE = P.VIEW_CHANNEL | P.SEND_MESSAGES | P.READ_HISTORY | P.ATTACH_FILES | P.ADD_REACTIONS
  | P.CREATE_INVITE | P.CHANGE_NICKNAME | P.CONNECT | P.SPEAK;
// Bits that only make sense server-wide, never in a channel overwrite.
export const SERVER_ONLY = P.ADMINISTRATOR | P.MANAGE_SERVER | P.MANAGE_ROLES | P.KICK_MEMBERS | P.BAN_MEMBERS
  | P.CHANGE_NICKNAME | P.MANAGE_NICKNAMES | P.CREATE_INVITE;

/**
 * Permission maths for one server. `ctx` holds the server row, its roles,
 * channels, overwrites and a Map of user id -> Set of role ids.
 */
export function basePerms(ctx, uid) {
  if (ctx.server.owner === uid) return ALL;
  let perms = ctx.everyone?.perms || 0;
  for (const rid of ctx.memberRoles.get(uid) || []) perms |= ctx.roleById.get(rid)?.perms || 0;
  return perms & P.ADMINISTRATOR ? ALL : perms;
}

export function overwritesOf(ctx, channel) {
  const own = ctx.overwrites.filter((o) => o.channel_id === channel.id);
  if (own.length || !channel.parent) return own;
  return ctx.overwrites.filter((o) => o.channel_id === channel.parent);
}

export function channelPerms(ctx, uid, channel) {
  const base = basePerms(ctx, uid);
  if (base === ALL) return ALL;
  let perms = base;
  const ows = overwritesOf(ctx, channel);
  const everyone = ows.find((o) => o.kind === "role" && o.target === ctx.everyone?.id);
  if (everyone) perms = (perms & ~everyone.deny) | everyone.allow;
  let allow = 0;
  let deny = 0;
  const mine = ctx.memberRoles.get(uid) || new Set();
  for (const o of ows) {
    if (o.kind === "role" && o.target !== ctx.everyone?.id && mine.has(o.target)) { allow |= o.allow; deny |= o.deny; }
  }
  perms = (perms & ~deny) | allow;
  const member = ows.find((o) => o.kind === "member" && o.target === uid);
  if (member) perms = (perms & ~member.deny) | member.allow;
  // Without View Channel nothing else in the channel applies.
  return perms & P.VIEW_CHANNEL ? perms : 0;
}

/** Highest role position, for "can only manage people below you". */
export function topOf(ctx, uid) {
  if (ctx.server.owner === uid) return Infinity;
  let top = 0;
  for (const rid of ctx.memberRoles.get(uid) || []) top = Math.max(top, ctx.roleById.get(rid)?.position || 0);
  return top;
}
