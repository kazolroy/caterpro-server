import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { Accounts, Bookings, Categories, Packages, Sessions, Transactions, Users } from "../config/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { escapeRegex, HttpError, oid, paging, parse } from "../utils/http.js";
import { categorySchema, managerSchema } from "../utils/schemas.js";
import { findBookings } from "../services/bookings.js";
import { withDetails } from "../services/packages.js";
import { analytics } from "../services/analytics.js";
import { notify } from "../services/notify.js";
import { toPackage } from "./manager.js";

const router = Router();
router.use(requireAuth, requireRole("admin"));
const like = (q: unknown) => ({ $regex: escapeRegex(String(q).slice(0, 80)), $options: "i" });

router.get("/stats", async (_req, res) => {
  const [data, customers, managers, packages] = await Promise.all([
    analytics({}),
    Users.countDocuments({ role: "customer" }),
    Users.countDocuments({ role: "manager" }),
    Packages.countDocuments({ deletedAt: null }),
  ]);
  res.json({ ...data, customers, managers, packages });
});

router.get("/users", async (req, res) => {
  const { role, search } = req.query;
  const match: Document = {};
  if (role === "customer" || role === "manager" || role === "admin") match.role = role;
  if (search) match.$or = [{ name: like(search) }, { email: like(search) }, { businessName: like(search) }];
  const p = paging(req.query);
  const [items, total, applications] = await Promise.all([
    Users.find(match).sort({ createdAt: -1 }).skip(p.skip).limit(p.limit).toArray(),
    Users.countDocuments(match),
    Users.find({ partnerRequest: "pending" }).toArray(),
  ]);
  res.json({ items, total, page: p.page, pages: Math.max(1, Math.ceil(total / p.limit)), applications });
});

router.get("/users/:id", async (req, res) => {
  const user = await Users.findOne({ _id: oid(req.params.id) });
  if (!user) throw new HttpError(404, "User not found");
  const key = user.role === "manager" ? "managerId" : "customerId";
  const [packages, bookings] = await Promise.all([
    Packages.find({ managerId: user._id, deletedAt: null }, { projection: { name: 1, pricePerPerson: 1, visible: 1, available: 1 } }).toArray(),
    Bookings.find({ [key]: user._id }, { projection: { code: 1, status: 1, paymentStatus: 1, totalAmount: 1, eventDate: 1, "packageSnapshot.name": 1 } }).sort({ createdAt: -1 }).limit(50).toArray(),
  ]);
  res.json({ user, packages, bookings });
});

router.post("/managers", async (req, res) => {
  const { password, ...data } = parse(managerSchema, req.body);
  if (await Users.findOne({ email: data.email })) throw new HttpError(409, "That email is already registered");
  const now = new Date();
  const _id = new ObjectId();
  const hash = await hashPassword(password);
  await Users.insertOne({ _id, ...data, role: "manager", status: "active", emailVerified: false, createdAt: now, updatedAt: now });
  // Same shape BetterAuth writes for e-mail/password accounts.
  await Accounts.insertOne({ accountId: _id.toString(), providerId: "credential", userId: _id, password: hash, createdAt: now, updatedAt: now });
  res.status(201).json({ _id, message: "Catering manager created" });
});

router.patch("/users/:id/role", async (req, res) => {
  const { role } = parse(z.object({ role: z.enum(["customer", "manager", "admin"]) }), req.body);
  const _id = oid(req.params.id);
  if (_id.equals(req.user._id)) throw new HttpError(409, "You cannot change your own role");
  const user = await Users.findOne({ _id });
  if (!user) throw new HttpError(404, "User not found");
  const open = { $in: ["pending" as const, "confirmed" as const, "preparation" as const, "in_progress" as const] };
  if (user.role === "manager" && role !== "manager" && (await Bookings.findOne({ managerId: _id, status: open })))
    throw new HttpError(409, "This manager still has open bookings");
  await Users.updateOne({ _id }, { $set: { role, partnerRequest: role === "manager" ? "approved" : null, updatedAt: new Date() } });
  if (user.role === "manager" && role !== "manager") await Packages.updateMany({ managerId: _id }, { $set: { available: false } });
  await notify(_id, "Your role changed", `You are now a ${role === "manager" ? "catering manager" : role}. Log in again to see your dashboard.`, "/dashboard");
  res.json({ message: "Role updated" });
});

router.patch("/users/:id/partner", async (req, res) => {
  const { approve } = parse(z.object({ approve: z.boolean() }), req.body);
  const _id = oid(req.params.id);
  const r = await Users.updateOne(
    { _id, partnerRequest: "pending" },
    { $set: approve ? { role: "manager", partnerRequest: "approved" } : { partnerRequest: "rejected" } },
  );
  if (!r.matchedCount) throw new HttpError(409, "No pending application");
  await notify(_id, approve ? "Partner application approved" : "Partner application declined",
    approve ? "Welcome aboard! Your manager dashboard is ready." : "Please contact us for details.", "/dashboard");
  res.json({ message: approve ? "Approved" : "Declined" });
});

router.patch("/users/:id/status", async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(["active", "inactive"]) }), req.body);
  const _id = oid(req.params.id);
  if (_id.equals(req.user._id)) throw new HttpError(409, "You cannot deactivate yourself");
  const r = await Users.updateOne({ _id }, { $set: { status, updatedAt: new Date() } });
  if (!r.matchedCount) throw new HttpError(404, "User not found");
  if (status === "inactive") await Sessions.deleteMany({ userId: _id });
  res.json({ message: status === "active" ? "Account activated" : "Account deactivated" });
});

router.get("/packages", async (req, res) => {
  const { search, category } = req.query;
  const match: Document = { deletedAt: null };
  if (search) match.name = like(search);
  if (typeof category === "string" && ObjectId.isValid(category)) match.categoryId = new ObjectId(category);
  res.json(await Packages.aggregate([{ $match: match }, { $sort: { createdAt: -1 } }, ...withDetails]).toArray());
});
router.put("/packages/:id", async (req, res) => {
  const r = await Packages.updateOne({ _id: oid(req.params.id), deletedAt: null }, { $set: { ...(await toPackage(req.body)), updatedAt: new Date() } });
  if (!r.matchedCount) throw new HttpError(404, "Package not found");
  res.json({ message: "Package updated" });
});
router.get("/packages/:id", async (req, res) => {
  const pkg = await Packages.findOne({ _id: oid(req.params.id), deletedAt: null });
  if (!pkg) throw new HttpError(404, "Package not found");
  res.json(pkg);
});
router.patch("/packages/:id/visibility", async (req, res) => {
  const { visible } = parse(z.object({ visible: z.boolean() }), req.body);
  const pkg = await Packages.findOneAndUpdate({ _id: oid(req.params.id) }, { $set: { visible } });
  if (!pkg) throw new HttpError(404, "Package not found");
  await notify(pkg.managerId, "Package visibility changed", `${pkg.name} is now ${visible ? "visible" : "hidden"}`, "/dashboard/manager/packages");
  res.json({ message: visible ? "Package is visible" : "Package hidden" });
});
router.delete("/packages/:id", async (req, res) => {
  const _id = oid(req.params.id);
  const pkg = await Packages.findOne({ _id });
  if (!pkg) throw new HttpError(404, "Package not found");
  if (await Bookings.findOne({ packageId: _id })) await Packages.updateOne({ _id }, { $set: { deletedAt: new Date(), visible: false } });
  else await Packages.deleteOne({ _id });
  await notify(pkg.managerId, "Package removed", `${pkg.name} was removed by an admin`, "/dashboard/manager/packages");
  res.json({ message: "Package removed" });
});

router.post("/categories", async (req, res) => {
  const { insertedId } = await Categories.insertOne({ ...parse(categorySchema, req.body), createdAt: new Date() });
  res.status(201).json({ _id: insertedId, message: "Category created" });
});
router.put("/categories/:id", async (req, res) => {
  const r = await Categories.updateOne({ _id: oid(req.params.id) }, { $set: parse(categorySchema, req.body) });
  if (!r.matchedCount) throw new HttpError(404, "Category not found");
  res.json({ message: "Category updated" });
});
router.delete("/categories/:id", async (req, res) => {
  const _id = oid(req.params.id);
  if (await Packages.findOne({ categoryId: _id, deletedAt: null })) throw new HttpError(409, "Move or remove its packages first");
  await Categories.deleteOne({ _id });
  res.json({ message: "Category deleted" });
});

router.get("/bookings", async (req, res) => {
  const { search, managerId, date, paymentStatus, status, issues } = req.query as Record<string, string | undefined>;
  const match: Document = {};
  if (managerId && ObjectId.isValid(managerId)) match.managerId = new ObjectId(managerId);
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) match.eventDate = new Date(`${date}T00:00:00Z`);
  if (paymentStatus) match.paymentStatus = String(paymentStatus);
  if (status) match.status = String(status);
  if (issues === "open") match["issue.status"] = "open";
  res.json(await findBookings(match, paging(req.query), search ? [{ $match: { "customer.name": like(search) } }] : []));
});

router.patch("/bookings/:id/issue", async (req, res) => {
  const { resolution } = parse(z.object({ resolution: z.string().trim().min(5).max(500) }), req.body);
  const booking = await Bookings.findOneAndUpdate(
    { _id: oid(req.params.id), "issue.status": "open" },
    { $set: { "issue.status": "resolved", "issue.resolution": resolution } },
  );
  if (!booking) throw new HttpError(409, "No open issue on this booking");
  await notify(booking.customerId, "Your issue was resolved", resolution, `/dashboard/customer/bookings/${booking._id}`);
  res.json({ message: "Issue resolved" });
});

// Stop a fraudulent or inappropriate booking. Paid bookings need a refund instead.
router.patch("/bookings/:id/cancel", async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(5).max(300) }), req.body);
  const booking = await Bookings.findOneAndUpdate(
    { _id: oid(req.params.id), paymentStatus: { $ne: "paid" }, status: { $nin: ["cancelled", "rejected"] } },
    { $set: { status: "cancelled" }, $push: { history: { status: "cancelled", at: new Date(), note: `Admin: ${reason}` } } },
  );
  if (!booking) throw new HttpError(409, "This booking cannot be cancelled");
  for (const [id, path] of [[booking.customerId, "customer"], [booking.managerId, "manager"]] as const)
    await notify(id, "Booking cancelled by admin", `${booking.code}: ${reason}`, `/dashboard/${path}/bookings/${booking._id}`);
  res.json({ message: "Booking cancelled" });
});

router.get("/transactions", async (req, res) => {
  const { status } = req.query;
  const person = (field: string, as: string): Document[] => [
    { $lookup: { from: "user", localField: field, foreignField: "_id", as, pipeline: [{ $project: { name: 1, email: 1, businessName: 1 } }] } },
    { $unwind: { path: `$${as}`, preserveNullAndEmptyArrays: true } },
  ];
  const [items, totals, awaiting] = await Promise.all([
    Transactions.aggregate([
      { $match: typeof status === "string" && status ? { status } : {} },
      { $sort: { createdAt: -1 } },
      { $limit: 200 },
      ...person("customerId", "customer"),
      ...person("managerId", "manager"),
      { $lookup: { from: "bookings", localField: "bookingId", foreignField: "_id", as: "booking", pipeline: [{ $project: { code: 1, "packageSnapshot.name": 1 } }] } },
      { $unwind: "$booking" },
      { $project: { gatewayUrl: 0 } },
    ]).toArray(),
    Transactions.aggregate([{ $group: { _id: "$status", amount: { $sum: "$amount" }, count: { $sum: 1 } } }]).toArray(),
    findBookings({ status: "completed", paymentStatus: { $in: ["pending", "failed"] } }, { page: 1, skip: 0, limit: 50 }),
  ]);
  res.json({ items, totals, awaiting: awaiting.items });
});

// Records a refund that was issued from the SSLCommerz merchant panel.
router.patch("/transactions/:id/refund", async (req, res) => {
  const { note } = parse(z.object({ note: z.string().trim().min(5).max(300) }), req.body);
  const tx = await Transactions.findOneAndUpdate(
    { _id: oid(req.params.id), status: "paid" },
    { $set: { status: "refunded", note, updatedAt: new Date() } },
  );
  if (!tx) throw new HttpError(409, "Only successful payments can be refunded");
  await Bookings.updateOne({ _id: tx.bookingId }, { $set: { paymentStatus: "refunded" } });
  await notify(tx.customerId, "Payment refunded", `${tx.amount} BDT was refunded`, `/dashboard/customer/bookings/${tx.bookingId}`);
  res.json({ message: "Marked as refunded" });
});

export default router;
