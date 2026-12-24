import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { Categories, Packages, Reviews } from "../config/db.js";
import { escapeRegex, HttpError, oid, paging } from "../utils/http.js";
import { publicMatch, withDetails } from "../services/packages.js";

const router = Router();
const activeManager = { $match: { "manager.status": "active" } };

router.get("/categories", async (_req, res) => {
  res.json(await Categories.find().sort({ name: 1 }).toArray());
});

router.get("/packages", async (req, res) => {
  const { search, category, minPrice, maxPrice, sort, featured } = req.query as Record<string, string | undefined>;
  const { page, limit, skip } = paging(req.query, 9);
  const match: Document = { ...publicMatch };
  if (search?.trim()) match.name = { $regex: escapeRegex(search.trim().slice(0, 80)), $options: "i" };
  if (category && ObjectId.isValid(category)) match.categoryId = new ObjectId(category);
  const price: Document = {};
  if (Number(minPrice) > 0) price.$gte = Number(minPrice);
  if (Number(maxPrice) > 0) price.$lte = Number(maxPrice);
  if (Object.keys(price).length) match.pricePerPerson = price;

  const order: Document =
    sort === "price_asc" ? { pricePerPerson: 1, _id: 1 }
    : sort === "price_desc" ? { pricePerPerson: -1, _id: 1 }
    : featured ? { rating: -1, createdAt: -1 }
    : { createdAt: -1, _id: 1 };

  const [result] = await Packages.aggregate([
    { $match: match },
    ...withDetails,
    activeManager,
    { $project: { menuItems: 0 } },
    { $facet: { items: [{ $sort: order }, { $skip: skip }, { $limit: limit }], total: [{ $count: "n" }] } },
  ]).toArray();
  const total = result.total[0]?.n ?? 0;
  res.json({ items: result.items, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

router.get("/packages/:id", async (req, res) => {
  const [pkg] = await Packages.aggregate([
    { $match: { _id: oid(req.params.id), ...publicMatch } },
    ...withDetails,
    activeManager,
  ]).toArray();
  if (!pkg) throw new HttpError(404, "This package is not available");
  res.json(pkg);
});

const reviewPipeline = (match: Document, limit: number): Document[] => [
  { $match: match },
  { $sort: { createdAt: -1 } },
  { $limit: limit },
  { $lookup: { from: "user", localField: "customerId", foreignField: "_id", as: "customer", pipeline: [{ $project: { _id: 0, name: 1, image: 1 } }] } },
  { $unwind: "$customer" },
  { $project: { rating: 1, comment: 1, createdAt: 1, customer: 1 } },
];

router.get("/packages/:id/reviews", async (req, res) => {
  res.json(await Reviews.aggregate(reviewPipeline({ packageId: oid(req.params.id) }, 20)).toArray());
});
router.get("/testimonials", async (_req, res) => {
  res.json(await Reviews.aggregate(reviewPipeline({ rating: { $gte: 4 } }, 6)).toArray());
});

export default router;
