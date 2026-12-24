import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId, type WithId } from "mongodb";
import { env } from "../config/env.js";
import { Users } from "../config/db.js";
import { HttpError } from "../utils/http.js";
import type { Role, User } from "../types.js";

declare global {
  namespace Express {
    interface Request {
      user: WithId<User>;
    }
  }
}

// Public keys published by BetterAuth's JWT plugin; cached by jose.
const JWKS = createRemoteJWKSet(new URL(`${env.clientUrl}/api/auth/jwks`));

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new HttpError(401, "Please log in to continue");
  let subject: string;
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: env.clientUrl, audience: env.clientUrl });
    subject = String(payload.sub);
  } catch {
    throw new HttpError(401, "Your session has expired. Please log in again");
  }
  // Role and status are read from the database, never trusted from the token,
  // so a demotion or deactivation takes effect immediately.
  const user = ObjectId.isValid(subject) ? await Users.findOne({ _id: new ObjectId(subject) }) : null;
  if (!user) throw new HttpError(401, "Account not found");
  if (user.status === "inactive") throw new HttpError(403, "Your account has been deactivated");
  req.user = user;
  next();
}

export const requireRole =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!roles.includes(req.user.role)) throw new HttpError(403, "You do not have permission to do this");
    next();
  };
