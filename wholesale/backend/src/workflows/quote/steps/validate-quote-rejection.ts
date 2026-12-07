import { MedusaError } from "@medusajs/framework/utils";
import { createStep } from "@medusajs/framework/workflows-sdk";
import { QueryQuote } from "../../../types";

export const validateQuoteRejectionStep = createStep(
  "validate-quote-rejection",
  async function ({ quote }: { quote: QueryQuote }) {
    if (["accepted"].includes(quote.status)) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Quote is already accepted by customer`
      );
    }
  }
);

// F-230: a customer rejects a quote only while it is open.
export const validateCustomerQuoteRejectionStep = createStep(
  "validate-customer-quote-rejection",
  async function ({ quote }: { quote: QueryQuote }) {
    if (!["pending_merchant", "pending_customer"].includes(quote.status)) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Cannot reject quote when quote status is ${quote.status}`
      );
    }
  }
);
