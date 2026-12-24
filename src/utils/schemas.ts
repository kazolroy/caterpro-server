import { z } from "zod";

const text = (min: number, max: number) => z.string().trim().min(min, `must be at least ${min} characters`).max(max);
export const imageUrl = z.url({ protocol: /^https?$/, message: "must be a valid image URL" }).max(600);
const optionalImage = z.union([imageUrl, z.literal("")]).default("");
const phone = z.string().trim().regex(/^\+?[0-9\s-]{7,20}$/, "must be a valid phone number");

export const categorySchema = z.object({ name: text(3, 60), description: text(10, 300), image: imageUrl });

export const menuItemSchema = z.object({
  _id: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  name: text(2, 80),
  description: text(5, 250),
  category: z.enum(["Appetizer", "Main Course", "Side Dish", "Dessert", "Beverage"]),
  image: optionalImage,
});

export const packageSchema = z.object({
  name: text(3, 80),
  shortDescription: text(10, 160),
  description: text(30, 2000),
  categoryId: z.string(),
  images: z.array(imageUrl).min(1, "add at least one image").max(6),
  pricePerPerson: z.number().int("must be a whole amount").min(50).max(100000),
  minGuests: z.number().int().min(1).max(5000),
  menuItems: z.array(menuItemSchema).min(1, "add at least one menu item").max(60),
  additionalInfo: z.string().trim().max(1000).default(""),
  available: z.boolean().default(true),
});

// Note: no price or total field — zod strips anything a client tries to inject.
export const bookingSchema = z.object({
  packageId: z.string(),
  eventType: text(3, 60),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a valid date"),
  eventTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "must be a valid time"),
  location: text(5, 250),
  contactPhone: phone,
  guestCount: z.number().int("must be a whole number").min(1).max(10000),
  specialInstructions: z.string().trim().max(1000).default(""),
});

export const profileSchema = z.object({
  name: text(2, 60),
  image: optionalImage,
  phone: z.union([phone, z.literal("")]).default(""),
  address: z.string().trim().max(250).default(""),
  businessName: z.string().trim().max(80).optional(),
  businessDescription: z.string().trim().max(1000).optional(),
  businessImage: optionalImage.optional(),
});

export const managerSchema = z.object({
  name: text(2, 60),
  email: z.email().transform((e) => e.toLowerCase()),
  password: z.string().min(8).max(128).regex(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, "needs upper, lower case and a number"),
  businessName: text(2, 80),
  phone,
});

export const partnerSchema = z.object({
  businessName: text(2, 80),
  businessDescription: text(20, 1000),
  phone,
  address: text(5, 250),
});
