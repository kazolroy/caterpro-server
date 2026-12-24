import { Router, urlencoded, type Request } from "express";
import { Bookings } from "../config/db.js";
import { env } from "../config/env.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { failPayment, startPayment, verifyPayment } from "../services/payment.js";
import { HttpError, oid } from "../utils/http.js";

const router = Router();

router.post("/init/:bookingId", requireAuth, requireRole("customer"), async (req, res) => {
  const booking = await Bookings.findOne({ _id: oid(req.params.bookingId), customerId: req.user._id });
  if (!booking) throw new HttpError(404, "Booking not found");
  res.json({ url: await startPayment(booking, req.user) });
});

// Gateway callbacks arrive as form posts without our auth token.
const form = urlencoded({ extended: false });
const field = (req: Request, name: string) => (typeof req.body?.[name] === "string" ? (req.body[name] as string) : "");
const back = (status: string, tranId: string) => `${env.clientUrl}/payment/${status}?tran=${encodeURIComponent(tranId)}`;

router.post("/success", form, async (req, res) => {
  const tranId = field(req, "tran_id");
  const ok = await verifyPayment(tranId, field(req, "val_id"));
  res.redirect(303, back(ok ? "success" : "fail", tranId));
});
router.post("/fail", form, async (req, res) => {
  await failPayment(field(req, "tran_id"), "Payment failed at gateway");
  res.redirect(303, back("fail", field(req, "tran_id")));
});
router.post("/cancel", form, async (req, res) => {
  await failPayment(field(req, "tran_id"), "Cancelled by customer");
  res.redirect(303, back("cancel", field(req, "tran_id")));
});
router.post("/ipn", form, async (req, res) => {
  const ok = await verifyPayment(field(req, "tran_id"), field(req, "val_id"));
  res.json({ verified: ok });
});

export default router;
