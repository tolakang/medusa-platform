import Link from "next/link";
import { Pager, Shell } from "@/components/shell";
import { day, money, toFulfil } from "@/lib/format";
import { requireVendor, vendorGet } from "@/lib/server/vendor";
import { FulfilButton } from "./fulfil-button";

export type VendorOrder = {
  id: string;
  display_id: number;
  status: string;
  created_at: string;
  email: string | null;
  currency_code: string;
  total: number;
  shipping_address: {
    first_name: string | null;
    last_name: string | null;
    address_1: string | null;
    address_2: string | null;
    city: string | null;
    province: string | null;
    postal_code: string | null;
    phone: string | null;
  } | null;
  items: {
    id: string;
    title: string;
    variant_title: string | null;
    variant_sku: string | null;
    quantity: number;
  }[];
  shipping_methods: { name: string }[];
  remaining: Record<string, number>;
  fully_fulfilled: boolean;
  // The customer's order (bug 2026-11-25): its number, whether it's paid,
  // and whether it was cancelled, so nothing unpaid is shipped.
  customer_order?: {
    display_id: number | null;
    payment: "paid" | "authorized" | "unpaid";
    canceled: boolean;
  } | null;

  commission: {
    rate: number;
    amount: number;
    payout_amount: number;
    status: string;
  } | null;
};

// TASKS P6-09: the vendor's orders (its child orders of each checkout, P6-05)
// with the delivery address and "Mark fulfilled" (P6-10). Twenty a page
// (audit B, MB16): "All" asks the backend for one page (limit and offset;
// `count` is the total) and cuts it locally if the backend sends more;
// "To fulfil" needs every order to filter, so it reads them all.
const PAGE_SIZE = 20;

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; page?: string }>;
}) {
  const query = await searchParams;
  const open = query.show === "open";
  const page = Math.max(1, Math.floor(Number(query.page)) || 1);
  const { token, vendor } = await requireVendor();
  if (vendor.status !== "active") {
    // Shell shows the review / paused screen (no data to load).
    return (
      <Shell vendor={vendor} active="/orders">
        {null}
      </Shell>
    );
  }
  const isOpen = (o: VendorOrder) =>
    o.status !== "canceled" && toFulfil(o.remaining) > 0;
  let orders: VendorOrder[];
  let total: number;
  if (open) {
    const { orders: all } = await vendorGet<{ orders: VendorOrder[] }>(
      token,
      "/vendors/me/orders",
    );
    const list = all.filter(isOpen);
    total = list.length;
    orders = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  } else {
    const data = await vendorGet<{ orders: VendorOrder[]; count?: number }>(
      token,
      "/vendors/me/orders",
      { limit: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE) },
    );
    total = data.count ?? data.orders.length;
    // A backend that ignores limit and offset sends everything: cut it here.
    orders =
      data.orders.length > PAGE_SIZE
        ? data.orders.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
        : data.orders;
  }
  return (
    <Shell vendor={vendor} active="/orders">
      <nav className="flex gap-2" aria-label="Show orders">
        <Link
          href="/orders?show=open"
          aria-current={open ? "page" : undefined}
          className={open ? "btn-primary" : "btn-secondary"}
        >
          To fulfil{open ? ` (${total})` : ""}
        </Link>
        <Link
          href="/orders"
          aria-current={open ? undefined : "page"}
          className={open ? "btn-secondary" : "btn-primary"}
        >
          All{open ? "" : ` (${total})`}
        </Link>
      </nav>
      {orders.length ? (
        orders.map((o) => {
          const a = o.shipping_address;
          const left = toFulfil(o.remaining);
          return (
            <section
              key={o.id}
              className="card flex flex-col gap-3 p-4 text-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">
                    <Link href={`/orders/${o.id}`} className="text-ui-fg-interactive">
                      Order #{o.display_id} · {day(o.created_at)}
                    </Link>
                  </h2>
                  <p className="text-ui-fg-subtle">
                    {o.status === "canceled"
                      ? "Canceled"
                      : left
                        ? `${left} to fulfil`
                        : "Fulfilled"}{" "}
                    · {o.shipping_methods.map((m) => m.name).join(", ")}
                  </p>
                </div>
                {o.status !== "canceled" && left > 0 && (
                  <FulfilButton orderId={o.id} />
                )}
              </div>
              <OrderFacts o={o} />
              <ul>
                {o.items.map((i) => (
                  <li key={i.id}>
                    {i.quantity} × {i.title}
                    {i.variant_title && i.variant_title !== "Default"
                      ? ` (${i.variant_title})`
                      : ""}
                    {i.variant_sku ? ` · ${i.variant_sku}` : ""}
                  </li>
                ))}
              </ul>
              {a && (
                <p className="text-ui-fg-subtle">
                  Deliver to{" "}
                  {[a.first_name, a.last_name].filter(Boolean).join(" ")},{" "}
                  {a.address_1}
                  {a.address_2 ? `, ${a.address_2}` : ""}, {a.city},{" "}
                  {a.province} {a.postal_code}
                  {a.phone ? ` · ${a.phone}` : ""}
                </p>
              )}
              <p>
                Total {money(o.total, o.currency_code)}
                {o.commission &&
                  ` · commission ${money(o.commission.amount, o.currency_code)} (${o.commission.rate}%) · you get ${money(
                    o.commission.payout_amount,
                    o.currency_code,
                  )}`}
              </p>
            </section>
          );
        })
      ) : (
        <p className="card p-4 text-sm text-ui-fg-subtle">
          {open ? (
            <>
              Nothing to fulfil. You&apos;re all caught up.{" "}
              <Link className="text-ui-fg-interactive hover:underline" href="/orders">
                See all orders
              </Link>
            </>
          ) : (
            <>
              No orders yet. Orders appear here when customers buy your approved products.{" "}
              <Link className="text-ui-fg-interactive hover:underline" href="/products">
                Manage your products
              </Link>
            </>
          )}
        </p>
      )}
      {total > PAGE_SIZE && (
        <Pager
          path="/orders"
          page={page}
          count={total}
          limit={PAGE_SIZE}
          extra={open ? "&show=open" : ""}
        />
      )}
    </Shell>
  );
}

const PAYMENT: Record<string, string> = {
  paid: "Paid",
  authorized: "Not paid yet (pay later): wait for the marketplace before you ship",
  unpaid: "Unpaid: don't ship yet",
};

/** Customer order number, payment, cancelled parent and tracking numbers. */
export function OrderFacts({
  o,
}: {
  o: Pick<VendorOrder, "customer_order"> & {
    fulfillments?: { id: string; labels?: { tracking_number: string | null }[] }[];
  };
}) {
  const c = o.customer_order;
  const tracking = (o.fulfillments ?? [])
    .flatMap((f) => f.labels ?? [])
    .map((l) => l.tracking_number)
    .filter(Boolean);
  return (
    <div className="flex flex-col gap-1 text-sm">
      {c?.canceled && (
        <p role="alert" className="rounded-lg bg-ui-tag-red-bg px-3 py-2 text-ui-tag-red-text">
          The customer&apos;s order was cancelled. Don&apos;t ship it.
        </p>
      )}
      {c && (
        <p className={c.payment === "paid" ? "text-ui-fg-subtle" : "text-ui-tag-orange-text"}>
          {c.display_id ? `Customer order #${c.display_id} · ` : ""}
          {PAYMENT[c.payment]}
        </p>
      )}
      {tracking.length > 0 && <p className="text-ui-fg-subtle">Tracking: {tracking.join(", ")}</p>}
    </div>
  );
}
