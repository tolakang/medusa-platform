import { useRemoteQueryStep } from "@medusajs/medusa/core-flows";
import { createWorkflow } from "@medusajs/framework/workflows-sdk";
import { QueryQuote } from "../../../types";
import { validateCustomerQuoteRejectionStep } from "../steps/validate-quote-rejection";
import { updateQuotesWorkflow } from "./update-quote";

/*
  A workflow that rejects a quote by a customer. 
  
  Once the customer rejects the quote, the decision then turns to the merchant to perform
  any further adjustments, or let it remain in a rejected state.
*/
export const customerRejectQuoteWorkflow = createWorkflow(
  "customer-reject-quote",
  function (input: { quote_id: string }) {
    const quote: QueryQuote = useRemoteQueryStep({
      entry_point: "quote",
      fields: ["id", "status"],
      variables: { id: input.quote_id },
      list: false,
      throw_if_key_not_found: true,
    });

    // F-230: only a quote still open can be rejected (an accepted one is an
    // order already).
    validateCustomerQuoteRejectionStep({ quote });

    updateQuotesWorkflow.runAsStep({
      input: [
        {
          id: input.quote_id,
          status: "customer_rejected",
        },
      ],
    });
  }
);
