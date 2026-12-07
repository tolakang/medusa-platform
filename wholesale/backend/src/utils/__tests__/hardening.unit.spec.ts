import { signUpApprovalWarning } from "../b2b-access";
import { withoutProductFields } from "../../api/store/catalog/middlewares";

// F-232 / F-232 (audit WA5, WA11).
describe("withoutProductFields", () => {
  it("drops every product field and keeps the rest", () => {
    expect(
      withoutProductFields(
        "id,name,*products,products.variants,+products.title,*category_children,category_children.products.title,-products"
      )
    ).toEqual("id,name,*category_children");
  });

  it("keeps fields that only contain the word", () => {
    expect(withoutProductFields("id,product_count,metadata.products_seen")).toEqual(
      "id,product_count,metadata.products_seen"
    );
  });
});

describe("signUpApprovalWarning", () => {
  it("warns when WHOLESALE_REQUIRE_APPROVAL is unset or empty", () => {
    expect(signUpApprovalWarning({})).toContain("WHOLESALE_REQUIRE_APPROVAL");
    expect(signUpApprovalWarning({ WHOLESALE_REQUIRE_APPROVAL: " " })).toContain("approved at once");
  });

  it("is silent when it is set either way", () => {
    expect(signUpApprovalWarning({ WHOLESALE_REQUIRE_APPROVAL: "true" })).toBeNull();
    expect(signUpApprovalWarning({ WHOLESALE_REQUIRE_APPROVAL: "false" })).toBeNull();
  });
});
