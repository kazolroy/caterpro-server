import { randomBytes } from "node:crypto";
import type { WithId } from "mongodb";
import { env } from "../config/env.js";
import { Bookings, Transactions } from "../config/db.js";
import { HttpError } from "../utils/http.js";
import { notify } from "./notify.js";
import type { Booking, User } from "../types.js";

/** Opens an SSLCommerz session for a completed, unpaid booking. */
export async function startPayment(booking: WithId<Booking>, user: WithId<User>) {
  if (booking.status !== "completed") throw new HttpError(409, "Payment opens after the event is completed");
  if (booking.paymentStatus === "paid" || booking.paymentStatus === "refunded") throw new HttpError(409, "This booking is already settled");
  if (!env.sslc.storeId) throw new HttpError(503, "Online payment is not configured yet");

  // Reuse a fresh session so two tabs cannot lead to two charges.
  const open = await Transactions.findOne({
    bookingId: booking._id, status: "pending", gatewayUrl: { $exists: true },
    createdAt: { $gt: new Date(Date.now() - 15 * 60000) },
  });
  if (open?.gatewayUrl) return open.gatewayUrl;

  const tranId = `CPT${Date.now().toString(36).toUpperCase()}${randomBytes(5).toString("hex").toUpperCase()}`;
  const now = new Date();
  await Transactions.insertOne({
    tranId, bookingId: booking._id, customerId: booking.customerId, managerId: booking.managerId,
    amount: booking.totalAmount, currency: "BDT", method: "SSLCommerz", status: "pending", createdAt: now, updatedAt: now,
  });

  const callback = (name: string) => `${env.serverUrl}/api/v1/payments/${name}`;
  const form = new URLSearchParams({
    store_id: env.sslc.storeId,
    store_passwd: env.sslc.password,
    total_amount: String(booking.totalAmount), // from the database only
    currency: "BDT",
    tran_id: tranId,
    success_url: callback("success"),
    fail_url: callback("fail"),
    cancel_url: callback("cancel"),
    ipn_url: callback("ipn"),
    product_name: booking.packageSnapshot.name,
    product_category: "Catering",
    product_profile: "non-physical-goods",
    shipping_method: "NO",
    num_of_item: "1",
    cus_name: user.name,
    cus_email: user.email,
    cus_add1: booking.location,
    cus_city: "Dhaka",
    cus_country: "Bangladesh",
    cus_phone: booking.contactPhone,
  });
  const response = await fetch(`${env.sslc.baseUrl}/gwprocess/v4/api.php`, { method: "POST", body: form, signal: AbortSignal.timeout(15000) })
    .then((r) => r.json() as Promise<{ status?: string; GatewayPageURL?: string; failedreason?: string }>)
    .catch(() => null);
  if (response?.status !== "SUCCESS" || !response.GatewayPageURL) {
    await Transactions.updateOne({ tranId }, { $set: { status: "failed", note: response?.failedreason ?? "Gateway unreachable" } });
    throw new HttpError(502, "The payment gateway did not respond. Please try again.");
  }
  await Transactions.updateOne({ tranId }, { $set: { gatewayUrl: response.GatewayPageURL } });
  return response.GatewayPageURL;
}

/**
 * The only place a booking becomes Paid. The browser's POST is never trusted:
 * the val_id is checked with SSLCommerz from our server. Safe to call repeatedly.
 */
export async function verifyPayment(tranId: string, valId: string) {
  const tx = await Transactions.findOne({ tranId });
  if (!tx || !valId) return false;
  if (tx.status === "paid") return true;
  if (tx.status === "refunded") return false;

  const query = new URLSearchParams({ val_id: valId, store_id: env.sslc.storeId, store_passwd: env.sslc.password, format: "json" });
  const result = await fetch(`${env.sslc.baseUrl}/validator/api/validationserverAPI.php?${query}`, { signal: AbortSignal.timeout(15000) })
    .then((r) => r.json() as Promise<Record<string, string>>)
    .catch(() => null);
  const valid =
    !!result &&
    (result.status === "VALID" || result.status === "VALIDATED") &&
    result.tran_id === tranId &&
    result.currency_type === "BDT" &&
    Math.abs(Number(result.currency_amount) - tx.amount) < 0.01;
  if (!valid) return false;

  const now = new Date();
  try {
    await Transactions.updateOne(
      { tranId, status: { $in: ["pending", "failed"] } },
      { $set: { status: "paid", valId, bankTranId: result.bank_tran_id, method: result.card_type || "SSLCommerz", updatedAt: now } },
    );
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    // A second real charge for the same booking: keep a record so it can be refunded.
    await Transactions.updateOne({ tranId }, { $set: { status: "failed", valId, note: "Duplicate charge — refund required", updatedAt: now } });
    return true;
  }
  const booking = await Bookings.findOneAndUpdate(
    { _id: tx.bookingId, paymentStatus: { $ne: "paid" } },
    { $set: { paymentStatus: "paid", paidAt: now } },
    { returnDocument: "after" },
  );
  if (booking) {
    await notify(booking.customerId, "Payment successful", `We received ${tx.amount} BDT for ${booking.code}`, `/dashboard/customer/bookings/${booking._id}`);
    await notify(booking.managerId, "Payment received", `${tx.amount} BDT received for ${booking.code}`, "/dashboard/manager/payments");
  }
  return true;
}

/** Failed or cancelled at the gateway. A paid booking is never downgraded. */
export async function failPayment(tranId: string, note: string) {
  const tx = await Transactions.findOneAndUpdate({ tranId, status: "pending" }, { $set: { status: "failed", note, updatedAt: new Date() } });
  if (tx) await Bookings.updateOne({ _id: tx.bookingId, paymentStatus: "pending" }, { $set: { paymentStatus: "failed" } });
}
