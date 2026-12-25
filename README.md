# CaterPro — Server

REST API for **CaterPro**, a catering service management platform where customers book catering packages and pay after the event.

**Live API:** https://caterpro-server-delta.vercel.app · **Client repository:** https://github.com/kazolroy/caterpro-client

## Key features
- BetterAuth JWT verification through JWKS, role-based middleware (admin, manager, customer) and ownership checks
- Package CRUD with embedded menus; backend search, filter, sort and pagination
- Booking workflow `pending → confirmed → preparation → in_progress → completed` with server-calculated totals
- SSLCommerz payment only after completion, server-side validation, duplicate-payment protection
- MongoDB aggregation pipelines for all dashboard analytics
- Gemini-powered CaterPro Assistant grounded in live package data
- In-app (and optional e-mail) notifications, reviews, wishlist

## npm packages
express, mongodb, zod, jose, better-auth (password hashing), cors, helmet, express-rate-limit, dotenv, nodemailer, tsx, typescript

## Run locally
```bash
npm install
cp .env.example .env      # fill in the values, including ADMIN_PASSWORD and DEMO_PASSWORD
npm run seed              # admin, demo managers and customer, categories, packages
npm run dev
```
The client must be running too: the server reads its public keys from `CLIENT_URL/api/auth/jwks`.

## Deploy (Vercel or Render)
- Set every variable from `.env.example`. `CLIENT_URL` must equal the client's `BETTER_AUTH_URL` exactly, with no trailing slash.
- `SERVER_URL` is this API's public URL (used for payment callbacks).
- In MongoDB Atlas allow access from `0.0.0.0/0`.
- Render: build `npm install`, start `npm start`. Vercel: import the repo as is.
- In the SSLCommerz panel set the IPN URL to `SERVER_URL/api/v1/payments/ipn`.

## API overview (prefix `/api/v1`)
| Area | Routes |
|---|---|
| Public | `/categories`, `/packages`, `/packages/:id`, `/testimonials`, `/assistant` |
| Any user | `/me`, `/notifications`, `/bookings/:id` |
| Customer | `/customer/*`, `/wishlist`, `/payments/init/:bookingId` |
| Manager | `/manager/*` |
| Admin | `/admin/*` |
| Gateway | `/payments/success`, `/fail`, `/cancel`, `/ipn` |
