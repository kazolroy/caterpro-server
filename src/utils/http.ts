import { ObjectId } from "mongodb";
import { z } from "zod";

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}
export const oid = (value: unknown): ObjectId => {
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) throw new HttpError(404, "Resource not found");
  return new ObjectId(value);
};
export const parse = <T extends z.ZodType>(schema: T, data: unknown): z.infer<T> => {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const details = result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
  throw new HttpError(400, details.map((d) => (d.field ? `${d.field}: ${d.message}` : d.message)).join(", "), details);
};
export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const paging = (query: Record<string, unknown>, size = 10) => {
  const page = Math.max(1, Math.floor(Number(query.page)) || 1);
  const limit = Math.min(50, Math.max(1, Math.floor(Number(query.limit)) || size));
  return { page, limit, skip: (page - 1) * limit };
};
