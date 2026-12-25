import "dotenv/config";

const required = (key: string) => {
  const value = process.env[key];
  if (!value) throw new Error(`Missing environment variable: ${key}`);
  return value;
};
const url = (key: string, fallback: string) => (process.env[key] || fallback).replace(/\/$/, "");

export const env = {
  port: Number(process.env.PORT || 5000),
  mongoUri: required("MONGODB_URI"),
  dbName: process.env.DB_NAME || "caterpro",
  clientUrl: url("CLIENT_URL", "http://localhost:3000"),
  serverUrl: url("SERVER_URL", "http://localhost:5000"),
  sslc: {
    storeId: process.env.SSLC_STORE_ID || "",
    password: process.env.SSLC_STORE_PASSWORD || "",
    baseUrl:
      process.env.SSLC_BASE_URL ||
      (process.env.SSLC_IS_LIVE === "true" ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com"),
  },
  geminiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
  smtpUrl: process.env.SMTP_URL || "",
  mailFrom: process.env.MAIL_FROM || "CaterPro <no-reply@caterpro.com>",
};
