import { companyFromJoinCode, companyJoinCode, JOIN_CODE_DAYS } from "../company-invite";

// F-231 (audit WA8): join codes expire.
const COMPANY = "comp_01ABCDEFGHJKMNPQRSTVWXYZ00";
const day = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 86400000);

describe("join codes", () => {
  it("work for the email they were made for, until their last day", () => {
    const code = companyJoinCode(COMPANY, "Bob@Example.com", day(0));
    expect(companyFromJoinCode(code, "bob@example.com", day(0))).toEqual(COMPANY);
    expect(companyFromJoinCode(code, "bob@example.com", day(JOIN_CODE_DAYS))).toEqual(COMPANY);
  });

  it("stop working after that", () => {
    const code = companyJoinCode(COMPANY, "bob@example.com", day(0));
    expect(companyFromJoinCode(code, "bob@example.com", day(JOIN_CODE_DAYS + 1))).toBeNull();
  });

  it("refuse another email, and a changed expiry", () => {
    const code = companyJoinCode(COMPANY, "bob@example.com", day(0));
    expect(companyFromJoinCode(code, "eve@example.com", day(1))).toBeNull();
    const [id, rest] = code.split(".");
    const later = `${id}.${(parseInt(rest.slice(0, 4), 36) + 400).toString(36).toUpperCase().padStart(4, "0")}${rest.slice(4)}`;
    expect(companyFromJoinCode(later, "bob@example.com", day(1))).toBeNull();
  });

  it("refuse a code in the old format (no expiry)", () => {
    expect(companyFromJoinCode(`${COMPANY}.ABCDEFGHJK`, "bob@example.com", day(1))).toBeNull();
  });

  it("ignore case and spaces", () => {
    const code = companyJoinCode(COMPANY, "bob@example.com", day(0));
    expect(companyFromJoinCode(` ${code.toLowerCase()} `, "bob@example.com", day(1))).toEqual(COMPANY);
  });
});
