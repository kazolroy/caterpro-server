import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { z } from "zod";
import { Bookings, Categories, Packages, Reviews, Transactions } from "../config/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError, oid, paging, parse } from "../utils/http.js";
import { packageSchema } from "../utils/schemas.js";
import { findBookings } from "../services/bookings.js";
import { withDetails } from "../services/packages.js";
import { analytics } from "../services/analytics.js";
import { notify } from "../services/notify.js";
import type { BookingStatus } from "../types.js";

const router = Router();
router.use(requireAuth, requireRole("manager"));

export async function toPackage(body: unknown) {
  const data = parse(packageSchema, body);
  const categoryId = oid(data.categoryId);
  if (!(await Categories.findOne({ _id: categoryId }))) throw new HttpError(400, "categoryId: choose an existing category");
  const menuItems = data.menuItems.map((m) => ({ ...m, _id: m._id ? new ObjectId(m._id) : new ObjectId() }));
  return { ...data, categoryId, menuItems };
}

router.get("/packages", async (req, res) => {
  res.json(await Packages.aggregate([
    { $match: { managerId: req.user._id, deletedAt: null } },
    { $sort: { createdAt: -1 } },
    ...withDetails,
  ]).toArray());
});
router.get("/packages/:id", async (req, res) => {
  const pkg = await Packages.findOne({ _id: oid(req.params.id), managerId: req.user._id, deletedAt: null });
  if (!pkg) throw new HttpError(404, "Package not found");
  res.json(pkg);
});
router.post("/packages", async (req, res) => {
  const now = new Date();
  const { insertedId } = await Packages.insertOne({
    ...(await toPackage(req.body)), managerId: req.user._id, visible: true, deletedAt: null, createdAt: now, updatedAt: now,
  });
  res.status(201).json({ _id: insertedId, message: "Package created" });
});
router.put("/packages/:id", async (req, res) => {
  const r = await Packages.updateOne(
    { _id: oid(req.params.id), managerId: req.user._id, deletedAt: null },
    { $set: { ...(await toPackage(req.body)), updatedAt: new Date() } },
  );
  if (!r.matchedCount) throw new HttpError(404, "Package not found");
  res.json({ message: "Package updated" });
});
router.delete("/packages/:id", async (req, res) => {
  const filter = { _id: oid(req.params.id), managerId: req.user._id, deletedAt: null };
  if (!(await Packages.findOne(filter))) throw new HttpError(404, "Package not found");
  // Keep booked packages (soft delete) so history stays intact.
  if (await Bookings.findOne({ packageId: filter._id })) await Packages.updateOne(filter, { $set: { deletedAt: new Date(), available: false } });
  else await Packages.deleteOne(filter);
  res.json({ message: "Package deleted" });
});

router.get("/bookings", async (req, res) => {
  const { status, group } = req.query;
  const match: Document = { managerId: req.user._id };
  if (typeof status === "string" && status) match.status = status;
  if (group === "events") match.status = typeof status === "string" && status ? status : { $in: ["confirmed", "preparation", "in_progress", "completed"] };
  res.json(await findBookings(match, paging(req.query, group === "events" ? 50 : 10)));
});

router.patch("/bookings/:id/decision", async (req, res) => {
  const { decision, reason } = parse(z.object({ decision: z.enum(["accept", "reject"]), reason: z.string().trim().max(300).optional() }), req.body);
  const status = decision === "accept" ? "confirmed" : "rejected";
  const booking = await Bookings.findOneAndUpdate(
    { _id: oid(req.params.id), managerId: req.user._id, status: "pending" },
    { $set: { status }, $push: { history: { status, at: new Date(), note: reason } } },
    { returnDocument: "after" },
  );
  if (!booking) throw new HttpError(409, "Only your pending requests can be accepted or rejected");
  await notify(
    booking.customerId,
    decision === "accept" ? "Booking accepted" : "Booking rejected",
    decision === "accept" ? `${booking.code} is confirmed. You pay after the event.` : `${booking.code} was rejected. ${reason ?? ""}`,
    `/dashboard/customer/bookings/${booking._id}`,
  );
  res.json(booking);
});

// Strict one-step workflow. "paid" is deliberately not reachable from here.
const previous: Partial<Record<BookingStatus, BookingStatus>> = { preparation: "confirmed", in_progress: "preparation", completed: "in_progress" };
router.patch("/bookings/:id/progress", async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(["preparation", "in_progress", "completed"]) }), req.body);
  const _id = oid(req.params.id);
  const current = await Bookings.findOne({ _id, managerId: req.user._id });
  if (!current) throw new HttpError(404, "Booking not found");
  if (current.status !== previous[status]) throw new HttpError(409, "Event status must move one step at a time");
  if (status === "completed" && current.eventDate.getTime() - 6 * 3600000 > Date.now())
    throw new HttpError(409, "An event cannot be completed before its date");
  const now = new Date();
  const booking = await Bookings.findOneAndUpdate(
    { _id, status: current.status },
    { $set: { status, ...(status === "completed" ? { completedAt: now } : {}) }, $push: { history: { status, at: now } } },
    { returnDocument: "after" },
  );
  if (!booking) throw new HttpError(409, "Booking changed, please refresh");
  await notify(
    booking.customerId,
    status === "completed" ? "Event completed — payment due" : "Event progress updated",
    status === "completed" ? `Please pay ${booking.totalAmount} BDT for ${booking.code}` : `${booking.code} is now ${status.replace("_", " ")}`,
    `/dashboard/customer/bookings/${booking._id}`,
  );
  res.json(booking);
});

router.get("/payments", async (req, res) => {
  const [transactions, awaiting, sums] = await Promise.all([
    Transactions.aggregate([
      { $match: { managerId: req.user._id } },
      { $sort: { createdAt: -1 } },
      { $lookup: { from: "user", localField: "customerId", foreignField: "_id", as: "customer", pipeline: [{ $project: { name: 1, email: 1 } }] } },
      { $unwind: "$customer" },
      { $lookup: { from: "bookings", localField: "bookingId", foreignField: "_id", as: "booking", pipeline: [{ $project: { code: 1, "packageSnapshot.name": 1, guestCount: 1, eventDate: 1 } }] } },
      { $unwind: "$booking" },
      { $project: { gatewayUrl: 0, valId: 0 } },
    ]).toArray(),
    findBookings({ managerId: req.user._id, status: "completed", paymentStatus: { $in: ["pending", "failed"] } }, { page: 1, skip: 0, limit: 50 }),
    Bookings.aggregate([
      { $match: { managerId: req.user._id, status: "completed" } },
      { $group: { _id: "$paymentStatus", amount: { $sum: "$totalAmount" }, count: { $sum: 1 } } },
    ]).toArray(),
  ]);
  const sum = (s: string[]) => sums.filter((x) => s.includes(x._id)).reduce((a, x) => a + x.amount, 0);
  res.json({ transactions, awaiting: awaiting.items, received: sum(["paid"]), pending: sum(["pending", "failed"]) });
});

router.get("/stats", async (req, res) => {
  const [data, packages, reviews] = await Promise.all([
    analytics({ managerId: req.user._id }),
    Packages.countDocuments({ managerId: req.user._id, deletedAt: null }),
    Reviews.aggregate([{ $match: { managerId: req.user._id } }, { $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 } } }]).toArray(),
  ]);
  res.json({ ...data, packages, rating: reviews[0]?.avg ?? null, reviewCount: reviews[0]?.count ?? 0 });
});

export default router;
