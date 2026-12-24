import type { Document } from "mongodb";
import { Bookings } from "../config/db.js";

const person = (from: string, as: string): Document[] => [
  { $lookup: { from: "user", localField: from, foreignField: "_id", as, pipeline: [{ $project: { name: 1, email: 1, image: 1, phone: 1, businessName: 1 } }] } },
  { $unwind: { path: `$${as}`, preserveNullAndEmptyArrays: true } },
];
export const bookingDetails: Document[] = [...person("customerId", "customer"), ...person("managerId", "manager")];

export const findBookings = async (match: Document, page: { skip: number; limit: number; page: number }, after: Document[] = []) => {
  const [r] = await Bookings.aggregate([
    { $match: match },
    ...bookingDetails,
    ...after,
    { $facet: { items: [{ $sort: { createdAt: -1 } }, { $skip: page.skip }, { $limit: page.limit }], total: [{ $count: "n" }] } },
  ]).toArray();
  const total = r.total[0]?.n ?? 0;
  return { items: r.items, total, page: page.page, pages: Math.max(1, Math.ceil(total / page.limit)) };
};
