import type { ErrorRequestHandler, RequestHandler } from "express";
import { HttpError } from "../utils/http.js";

export const notFound: RequestHandler = (req, res) => {
  res.status(404).json({ message: `Route not found: ${req.method} ${req.path}` });
};

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof HttpError) return void res.status(error.status).json({ message: error.message, details: error.details });
  if (error?.code === 11000) return void res.status(409).json({ message: "That record already exists" });
  if (error?.type === "entity.parse.failed") return void res.status(400).json({ message: "Invalid JSON body" });
  console.error(error);
  res.status(500).json({ message: "Something went wrong on our side. Please try again." });
};
