import type { Document } from "mongodb";
import { Bookings } from "../config/db.js";

const count = (cond: Document) => ({ $sum: { $cond: [cond, 1, 0] } });
const paid = { $eq: ["$paymentStatus", "paid"] };
const unpaid = { $and: [{ $eq: ["$status", "completed"] }, { $in: ["$paymentStatus", ["pending", "failed"]] }] };

/** All dashboard numbers come from one aggregation pipeline. */
export async function analytics(match: Document) {
  const [r] = await Bookings.aggregate([
    { $match: match },
    {
      $facet: {
        totals: [{ $group: {
          _id: null,
          bookings: { $sum: 1 },
          pending: count({ $eq: ["$status", "pending"] }),
          confirmed: count({ $in: ["$status", ["confirmed", "preparation", "in_progress"]] }),
          completed: count({ $eq: ["$status", "completed"] }),
          revenue: { $sum: { $cond: [paid, "$totalAmount", 0] } },
          successful: count(paid),
          awaiting: count(unpaid),
          awaitingAmount: { $sum: { $cond: [unpaid, "$totalAmount", 0] } },
        } }],
        monthly: [
          { $match: { paymentStatus: "paid" } },
          { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$paidAt", timezone: "Asia/Dhaka" } }, revenue: { $sum: "$totalAmount" } } },
          { $sort: { _id: -1 } },
          { $limit: 12 },
          { $sort: { _id: 1 } },
          { $project: { _id: 0, month: "$_id", revenue: 1 } },
        ],
        statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }, { $project: { _id: 0, status: "$_id", count: 1 } }],
        popular: [
          { $match: { status: { $nin: ["cancelled", "rejected"] } } },
          { $group: { _id: "$packageId", name: { $last: "$packageSnapshot.name" }, bookings: { $sum: 1 } } },
          { $sort: { bookings: -1 } },
          { $limit: 5 },
        ],
        byManager: [
          { $group: { _id: "$managerId", bookings: { $sum: 1 } } },
          { $sort: { bookings: -1 } },
          { $limit: 8 },
          { $lookup: { from: "user", localField: "_id", foreignField: "_id", as: "m" } },
          { $project: { bookings: 1, name: { $ifNull: [{ $first: "$m.businessName" }, { $first: "$m.name" }] } } },
        ],
        awaitingList: [
          { $match: { status: "completed", paymentStatus: { $in: ["pending", "failed"] } } },
          { $sort: { completedAt: 1 } },
          { $limit: 10 },
          { $project: { code: 1, totalAmount: 1, eventDate: 1, "packageSnapshot.name": 1 } },
        ],
        recent: [{ $sort: { createdAt: -1 } }, { $limit: 5 }],
      },
    },
  ]).toArray();
  const empty = { bookings: 0, pending: 0, confirmed: 0, completed: 0, revenue: 0, successful: 0, awaiting: 0, awaitingAmount: 0 };
  const { totals, ...rest } = r;
  return { ...empty, ...totals[0], ...rest } as Document;
}
