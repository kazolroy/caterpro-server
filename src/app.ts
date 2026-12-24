import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import { errorHandler, notFound } from "./middleware/error.js";
import publicRoutes from "./routes/public.js";
import accountRoutes from "./routes/account.js";
import customerRoutes from "./routes/customer.js";
import managerRoutes from "./routes/manager.js";
import adminRoutes from "./routes/admin.js";
import paymentRoutes from "./routes/payments.js";
import assistantRoutes from "./routes/assistant.js";

const app = express();
app.set("trust proxy", 1);
app.use(helmet());
// Gateway callbacks come from SSLCommerz (or a null origin), so they skip the CORS allow-list.
const restrict = cors({ origin: env.clientUrl, credentials: true });
app.use((req, res, next) => (req.path.startsWith("/api/v1/payments/") ? next() : restrict(req, res, next)));
app.use(express.json({ limit: "200kb" }));

app.get("/", (_req, res) => void res.json({ name: "CaterPro API", status: "ok" }));
app.use(async (_req, _res, next) => {
  await connectDB();
  next();
});

app.use("/api/v1/payments", paymentRoutes);
app.use("/api/v1/assistant", assistantRoutes);
app.use("/api/v1/customer", customerRoutes);
app.use("/api/v1/manager", managerRoutes);
app.use("/api/v1/admin", adminRoutes);
app.use("/api/v1", publicRoutes);
app.use("/api/v1", (req, res, next) =>
  /^\/(me|partner-request|notifications|bookings|wishlist)(\/|$)/.test(req.path) ? accountRoutes(req, res, next) : next(),
);

app.use(notFound);
app.use(errorHandler);
export default app;
