import { HEAD_ADMIN_ID, audit, fail, putSetting } from "./util.js";

export const DONATIONS_VENMO_KEY = "donations_venmo";

export async function saveDonationsVenmo(c, value) {
  if (c.user.id !== HEAD_ADMIN_ID) return fail("Only the head admin can change the donation recipient.", 403);
  if (typeof value !== "string") return fail("Enter a Venmo username.");
  const input = value.trim();
  const username = input.replace(/^@/, "");
  if (input && !/^[a-z0-9][a-z0-9_-]{0,29}$/i.test(username)) {
    return fail("Enter a Venmo username using letters, numbers, hyphens or underscores.");
  }

  await putSetting(c, DONATIONS_VENMO_KEY, username || null);
  await audit(c, "admin.donations_venmo", "setting", DONATIONS_VENMO_KEY, { username: username || null });
  c.notes.push({ ids: "all", event: { t: "site" } });
  return null;
}

