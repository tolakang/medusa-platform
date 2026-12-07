import { createHmac, timingSafeEqual } from "node:crypto";

// Joining a company needs the colleague's consent (REVIEW_FIXES B14). The
// starter let a company admin add any customer by id, without asking, and
// showed the admin that customer's email and phone. Now the admin asks for a
// join code for an email and gives it to the colleague; the colleague, signed
// in with that email, joins with it.
//
// Code = "<company id>.<4 characters of expiry><10 characters>". The expiry is
// the last valid day (days since 1970, base 36, upper case); the 10 characters
// come from the company id, the email and the expiry with a server secret
// (HMAC). Nothing is stored. A code works for JOIN_CODE_DAYS days (F-231, audit
// WA8): before, a leaked code stayed valid for that email forever and could
// only be cancelled by changing the secret for every company. Codes made
// before F-231 (no expiry) are refused; the admin makes a new one.

export const JOIN_CODE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_LENGTH = 4;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const LENGTH = 10;

const secret = () => {
  const value =
    process.env.INVITE_CODE_SECRET ||
    process.env.COOKIE_SECRET ||
    process.env.JWT_SECRET;
  if (value) {
    return value;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Set COOKIE_SECRET (or INVITE_CODE_SECRET) to issue join codes.");
  }
  return "supersecret";
};

const normalizeEmail = (email: string) => email.trim().toLowerCase();

const signature = (companyId: string, email: string, expiry: string) => {
  const digest = createHmac("sha256", secret())
    .update(`company-invite:${companyId}:${normalizeEmail(email)}:${expiry}`)
    .digest();
  let code = "";
  for (let i = 0; i < LENGTH; i++) {
    code += ALPHABET[digest[i] % ALPHABET.length];
  }
  return code;
};

const expiryDay = (now: Date) => Math.floor(now.getTime() / DAY_MS) + JOIN_CODE_DAYS;
const encodeDay = (day: number) => day.toString(36).toUpperCase().padStart(EXPIRY_LENGTH, "0");

/** The join code of one company for one email, valid for JOIN_CODE_DAYS days. */
export const companyJoinCode = (companyId: string, email: string, now: Date = new Date()) => {
  const expiry = encodeDay(expiryDay(now));
  return `${companyId}.${expiry}${signature(companyId, email, expiry)}`;
};

/** When a code made `now` stops working (the end of its last day, UTC). */
export const joinCodeExpiresAt = (now: Date = new Date()) =>
  new Date((expiryDay(now) + 1) * DAY_MS);

/**
 * The company a join code is for, when it was made for this email and has not
 * expired; else null. Case and spaces in the code don't matter.
 */
export function companyFromJoinCode(
  code: unknown,
  email: string,
  now: Date = new Date()
): string | null {
  if (typeof code !== "string") {
    return null;
  }
  const [rawId, given] = code.trim().split(".");
  // Company ids are "comp_" + an upper-case ULID, so the whole code is
  // case-insensitive (a lower-cased code used to be refused).
  if (!rawId || !given || !/^comp_[A-Za-z0-9]+$/i.test(rawId)) {
    return null;
  }
  const companyId = `comp_${rawId.slice(5).toUpperCase()}`;
  const clean = given.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const expiry = clean.slice(0, EXPIRY_LENGTH);
  const day = parseInt(expiry, 36);
  if (clean.length !== EXPIRY_LENGTH + LENGTH || !Number.isFinite(day)) {
    return null;
  }
  const a = Buffer.from(clean.slice(EXPIRY_LENGTH));
  const b = Buffer.from(signature(companyId, email, expiry));
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }
  return Math.floor(now.getTime() / DAY_MS) <= day ? companyId : null;
}
