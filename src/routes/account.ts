import { Router } from "express";
import { z } from "zod";
import { Bookings, Notifications, Packages, Reviews, Users, Wishlists } from "../config/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError, oid, parse } from "../utils/http.js";
import { partnerSchema, profileSchema } from "../utils/schemas.js";
import { withDetails, publicMatch } from "../services/packages.js";
import { bookingDetails } from "../services/bookings.js";
import { notify } from "../services/notify.js";

const router = Router();
router.use(requireAuth);

router.get("/me", (req, res) => void res.json(req.user));

router.patch("/me", async (req, res) => {
  const { businessName, businessDescription, businessImage, ...personal } = parse(profileSchema, req.body);
  const business = req.user.role === "manager" ? { businessName, businessDescription, businessImage } : {};
  const update = Object.fromEntries(Object.entries({ ...personal, ...business }).filter(([, v]) => v !== undefined));
  await Users.updateOne({ _id: req.user._id }, { $set: { ...update, updatedAt: new Date() } });
  res.json(await Users.findOne({ _id: req.user._id }));
});

// A customer asks to become a partner; only an admin can grant the role.
router.post("/partner-request", requireRole("customer"), async (req, res) => {
  const data = parse(partnerSchema, req.body);
  if (req.user.partnerRequest === "pending") throw new HttpError(409, "Your application is already under review");
  await Users.updateOne({ _id: req.user._id }, { $set: { ...data, partnerRequest: "pending", updatedAt: new Date() } });
  for await (const admin of Users.find({ role: "admin" }))
    await notify(admin._id, "New partner application", `${data.businessName} applied to become a catering partner`, "/dashboard/admin/managers");
  res.status(201).json({ message: "Application submitted. An admin will review it." });
});

router.get("/notifications", async (req, res) => {
  const [items, unread] = await Promise.all([
    Notifications.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(20).toArray(),
    Notifications.countDocuments({ userId: req.user._id, read: false }),
  ]);
  res.json({ items, unread });
});
router.patch("/notifications/read", async (req, res) => {
  await Notifications.updateMany({ userId: req.user._id, read: false }, { $set: { read: true } });
  res.json({ message: "ok" });
});

// Booking details are readable by the owner, the assigned manager and admins only.
router.get("/bookings/:id", async (req, res) => {
  const match: Record<string, unknown> = { _id: oid(req.params.id) };
  if (req.user.role === "customer") match.customerId = req.user._id;
  if (req.user.role === "manager") match.managerId = req.user._id;
  const [booking] = await Bookings.aggregate([
    { $match: match },
    ...bookingDetails,
    { $lookup: { from: "transactions", localField: "_id", foreignField: "bookingId", as: "transactions", pipeline: [{ $sort: { createdAt: -1 } }, { $project: { gatewayUrl: 0, valId: 0 } }] } },
    { $lookup: { from: "reviews", localField: "_id", foreignField: "bookingId", as: "review" } },
    { $unwind: { path: "$review", preserveNullAndEmptyArrays: true } },
  ]).toArray();
  if (!booking) throw new HttpError(404, "Booking not found");
  res.json(booking);
});

router.get("/wishlist", requireRole("customer"), async (req, res) => {
  const saved = await Wishlists.find({ userId: req.user._id }).toArray();
  const items = await Packages.aggregate([
    { $match: { _id: { $in: saved.map((s) => s.packageId) }, ...publicMatch } },
    ...withDetails,
    { $project: { menuItems: 0 } },
  ]).toArray();
  res.json(items);
});
router.post("/wishlist/:id", requireRole("customer"), async (req, res) => {
  const key = { userId: req.user._id, packageId: oid(req.params.id) };
  if ((await Wishlists.deleteOne(key)).deletedCount) return void res.json({ saved: false });
  if (!(await Packages.findOne({ _id: key.packageId, ...publicMatch }))) throw new HttpError(404, "Package not found");
  await Wishlists.insertOne({ ...key, createdAt: new Date() });
  res.json({ saved: true });
});

router.post("/bookings/:id/review", requireRole("customer"), async (req, res) => {
  const data = parse(z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().min(10).max(500) }), req.body);
  const booking = await Bookings.findOne({ _id: oid(req.params.id), customerId: req.user._id });
  if (!booking) throw new HttpError(404, "Booking not found");
  if (booking.status !== "completed") throw new HttpError(409, "You can review after the event is completed");
  if (await Reviews.findOne({ bookingId: booking._id })) throw new HttpError(409, "You already reviewed this booking");
  await Reviews.insertOne({ ...data, bookingId: booking._id, packageId: booking.packageId, customerId: req.user._id, managerId: booking.managerId, createdAt: new Date() });
  await notify(booking.managerId, "New review", `${req.user.name} rated ${booking.packageSnapshot.name} ${data.rating}/5`, "/dashboard/manager");
  res.status(201).json({ message: "Thank you for your review" });
});

export default router;
