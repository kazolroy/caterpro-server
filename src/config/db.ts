import { MongoClient, ObjectId } from "mongodb";
import { env } from "./env.js";
import type { Booking, CateringPackage, Category, Notification, Review, Transaction, User } from "../types.js";

// One client per process so serverless invocations reuse the pool.
const client = new MongoClient(env.mongoUri);
export const db = client.db(env.dbName);

export const Users = db.collection<User>("user");
export const Accounts = db.collection("account");
export const Sessions = db.collection("session");
export const Categories = db.collection<Category>("categories");
export const Packages = db.collection<CateringPackage>("packages");
export const Bookings = db.collection<Booking>("bookings");
export const Transactions = db.collection<Transaction>("transactions");
export const Reviews = db.collection<Review>("reviews");
export const Notifications = db.collection<Notification>("notifications");
export const Wishlists = db.collection<{ userId: ObjectId; packageId: ObjectId; createdAt: Date }>("wishlists");

let ready: Promise<unknown> | null = null;
export const connectDB = () =>
  (ready ??= client
    .connect()
    .then(() =>
      Promise.all([
        Users.createIndex({ email: 1 }, { unique: true }),
        Categories.createIndex({ name: 1 }, { unique: true }),
        Packages.createIndex({ managerId: 1 }),
        Bookings.createIndex({ customerId: 1, createdAt: -1 }),
        Bookings.createIndex({ managerId: 1, createdAt: -1 }),
        Transactions.createIndex({ tranId: 1 }, { unique: true }),
        // The database itself refuses a second successful payment for a booking.
        Transactions.createIndex({ bookingId: 1 }, { unique: true, partialFilterExpression: { status: "paid" } }),
        Reviews.createIndex({ bookingId: 1 }, { unique: true }),
        Wishlists.createIndex({ userId: 1, packageId: 1 }, { unique: true }),
        Notifications.createIndex({ userId: 1, createdAt: -1 }),
      ]),
    )
    .catch((error) => {
      ready = null;
      throw error;
    }));
export const closeDB = () => client.close();
