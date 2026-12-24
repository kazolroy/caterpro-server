import type { ObjectId } from "mongodb";

export type Role = "customer" | "manager" | "admin";
export type BookingStatus =
  | "pending" | "confirmed" | "preparation" | "in_progress" | "completed" | "rejected" | "cancelled";
export type PaymentStatus = "pending" | "paid" | "failed" | "refunded";

export interface User {
  _id?: ObjectId;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
  role: Role;
  status: "active" | "inactive";
  phone?: string;
  address?: string;
  businessName?: string;
  businessDescription?: string;
  businessImage?: string;
  partnerRequest?: "pending" | "approved" | "rejected" | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface Category {
  _id?: ObjectId;
  name: string;
  description: string;
  image: string;
  createdAt: Date;
}
export interface MenuItem {
  _id: ObjectId;
  name: string;
  description: string;
  category: string;
  image?: string;
}
export interface CateringPackage {
  _id?: ObjectId;
  managerId: ObjectId;
  categoryId: ObjectId;
  name: string;
  shortDescription: string;
  description: string;
  images: string[];
  pricePerPerson: number;
  minGuests: number;
  menuItems: MenuItem[];
  additionalInfo: string;
  available: boolean; // controlled by the manager
  visible: boolean; // controlled by the admin
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
export interface Booking {
  _id?: ObjectId;
  code: string;
  customerId: ObjectId;
  managerId: ObjectId;
  packageId: ObjectId;
  // Frozen copy so later edits never rewrite history.
  packageSnapshot: {
    name: string;
    image: string;
    pricePerPerson: number;
    minGuests: number;
    categoryName: string;
    menuItems: MenuItem[];
  };
  eventType: string;
  eventDate: Date;
  eventTime: string;
  location: string;
  contactPhone: string;
  guestCount: number;
  specialInstructions: string;
  totalAmount: number;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  history: { status: BookingStatus; at: Date; note?: string }[];
  issue?: { message: string; status: "open" | "resolved"; resolution?: string; createdAt: Date } | null;
  createdAt: Date;
  completedAt?: Date;
  paidAt?: Date;
}
export interface Transaction {
  _id?: ObjectId;
  tranId: string;
  bookingId: ObjectId;
  customerId: ObjectId;
  managerId: ObjectId;
  amount: number;
  currency: "BDT";
  method: string;
  status: PaymentStatus;
  gatewayUrl?: string;
  valId?: string;
  bankTranId?: string;
  note?: string;
  createdAt: Date;
  updatedAt: Date;
}
export interface Review {
  _id?: ObjectId;
  bookingId: ObjectId;
  packageId: ObjectId;
  customerId: ObjectId;
  managerId: ObjectId;
  rating: number;
  comment: string;
  createdAt: Date;
}
export interface Notification {
  _id?: ObjectId;
  userId: ObjectId;
  title: string;
  message: string;
  link: string;
  read: boolean;
  createdAt: Date;
}
