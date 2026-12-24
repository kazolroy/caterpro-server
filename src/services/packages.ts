import type { Document } from "mongodb";

/** Joins category, manager (public fields only) and rating onto packages. */
export const withDetails: Document[] = [
  { $lookup: { from: "categories", localField: "categoryId", foreignField: "_id", as: "category" } },
  { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: "user",
      localField: "managerId",
      foreignField: "_id",
      as: "manager",
      pipeline: [{ $project: { name: 1, image: 1, businessName: 1, businessDescription: 1, businessImage: 1, phone: 1, address: 1, status: 1 } }],
    },
  },
  { $unwind: "$manager" },
  { $lookup: { from: "reviews", localField: "_id", foreignField: "packageId", as: "reviews" } },
  { $addFields: { rating: { $avg: "$reviews.rating" }, reviewCount: { $size: "$reviews" } } },
  { $project: { reviews: 0 } },
];

/** What the public is allowed to see. */
export const publicMatch = { visible: true, available: true, deletedAt: null };
