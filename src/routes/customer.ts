import { Router } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { Bookings, Categories, Packages, Transactions, Users } from "../config/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError, oid, paging, parse } from "../utils/http.js";
import { bookingSchema } from "../utils/schemas.js";
import { findBookings } from "../services/bookings.js";
import { publicMatch } from "../services/packages.js";
import { notify } from "../services/notify.js";

const router = Router();
router.use(requireAuth, requireRole("customer"));

/** Today in Bangladesh as YYYY-MM-DD. */
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());

router.post("/bookings", async (req, res) => {
  const data = parse(bookingSchema, req.body);
  const eventDate = new Date(`${data.eventDate}T00:00:00Z`);
  const latest = new Date(Date.now() + 730 * 86400000);
  if (Number.isNaN(+eventDate) || eventDate.toISOString().slice(0, 10) !== data.eventDate) throw new HttpError(400, "eventDate: that date does not exist");
  if (data.eventDate <= today()) throw new HttpError(400, "eventDate: choose a future date");
  if (eventDate > latest) throw new HttpError(400, "eventDate: bookings open up to two years ahead");

  const pkg = await Packages.findOne({ _id: oid(data.packageId), ...publicMatch });
  if (!pkg || !(await Users.findOne({ _id: pkg.managerId, status: "active" }))) throw new HttpError(404, "This package is not available");
  if (data.guestCount < pkg.minGuests) throw new HttpError(400, `guestCount: this package needs at least ${pkg.minGuests} guests`);
  if (await Bookings.findOne({ customerId: req.user._id, packageId: pkg._id, eventDate, status: "pending" }))
    throw new HttpError(409, "You already have a pending request for this package on that date");

  const category = await Categories.findOne({ _id: pkg.categoryId });
  const now = new Date();
  const { packageId, eventDate: _date, ...details } = data;
  const { insertedId } = await Bookings.insertOne({
    ...details,
    eventDate,
    code: `CP-${randomBytes(4).toString("hex").toUpperCase()}`,
    customerId: req.user._id,
    managerId: pkg.managerId,
    packageId: pkg._id,
    packageSnapshot: {
      name: pkg.name,
      image: pkg.images[0],
      pricePerPerson: pkg.pricePerPerson,
      minGuests: pkg.minGuests,
      categoryName: category?.name ?? "Catering",
      menuItems: pkg.menuItems,
    },
    // Always computed here from the stored price.
    totalAmount: pkg.pricePerPerson * data.guestCount,
    status: "pending",
    paymentStatus: "pending",
    history: [{ status: "pending", at: now }],
    createdAt: now,
  });
  const link = `/dashboard/customer/bookings/${insertedId}`;
  await notify(req.user._id, "Quotation generated", `Your quotation for ${pkg.name} is ${pkg.pricePerPerson * data.guestCount} BDT`, link);
  await notify(pkg.managerId, "New booking request", `${req.user.name} requested ${pkg.name} for ${data.guestCount} guests`, `/dashboard/manager/bookings/${insertedId}`);
  res.status(201).json({ _id: insertedId, message: "Booking request submitted" });
});

router.get("/bookings", async (req, res) => {
  const { status } = req.query;
  const match = { customerId: req.user._id, ...(typeof status === "string" && status ? { status } : {}) };
  res.json(await findBookings(match, paging(req.query)));
});

router.patch("/bookings/:id/cancel", async (req, res) => {
  const now = new Date();
  // The status filter makes this atomic: an accepted booking can no longer be cancelled.
  const booking = await Bookings.findOneAndUpdate(
    { _id: oid(req.params.id), customerId: req.user._id, status: "pending" },
    { $set: { status: "cancelled" }, $push: { history: { status: "cancelled", at: now } } },
    { returnDocument: "after" },
  );
  if (!booking) throw new HttpError(409, "Only your pending requests can be cancelled");
  await notify(booking.managerId, "Booking cancelled", `${req.user.name} cancelled ${booking.code}`, `/dashboard/manager/bookings/${booking._id}`);
  res.json(booking);
});

router.post("/bookings/:id/issue", async (req, res) => {
  const { message } = parse(z.object({ message: z.string().trim().min(10).max(500) }), req.body);
  const r = await Bookings.updateOne(
    { _id: oid(req.params.id), customerId: req.user._id },
    { $set: { issue: { message, status: "open", createdAt: new Date() } } },
  );
  if (!r.matchedCount) throw new HttpError(404, "Booking not found");
  for await (const admin of Users.find({ role: "admin" })) await notify(admin._id, "Booking issue reported", message, "/dashboard/admin/bookings");
  res.status(201).json({ message: "Issue reported to the admin team" });
});

router.get("/payments", async (req, res) => {
  res.json(await Transactions.aggregate([
    { $match: { customerId: req.user._id } },
    { $sort: { createdAt: -1 } },
    { $lookup: { from: "bookings", localField: "bookingId", foreignField: "_id", as: "booking" } },
    { $unwind: "$booking" },
    { $project: { tranId: 1, amount: 1, method: 1, status: 1, createdAt: 1, bookingId: 1, "booking.code": 1, "booking.packageSnapshot.name": 1 } },
  ]).toArray());
});

router.get("/stats", async (req, res) => {
  const [r] = await Bookings.aggregate([
    { $match: { customerId: req.user._id } },
    {
      $facet: {
        totals: [{ $group: {
          _id: null,
          total: { $sum: 1 },
          pending: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
          confirmed: { $sum: { $cond: [{ $in: ["$status", ["confirmed", "preparation", "in_progress"]] }, 1, 0] } },
          completed: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
          paid: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0] } },
          due: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "completed"] }, { $in: ["$paymentStatus", ["pending", "failed"]] }] }, "$totalAmount", 0] } },
        } }],
        statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        recent: [{ $sort: { createdAt: -1 } }, { $limit: 5 }],
      },
    },
  ]).toArray();
  const t = r.totals[0] ?? { total: 0, pending: 0, confirmed: 0, completed: 0, paid: 0, due: 0 };
  res.json({ ...t, statuses: r.statuses, recent: r.recent });
});

export default router;
