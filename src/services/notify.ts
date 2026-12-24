import nodemailer from "nodemailer";
import type { ObjectId } from "mongodb";
import { Notifications, Users } from "../config/db.js";
import { env } from "../config/env.js";

const mailer = env.smtpUrl ? nodemailer.createTransport(env.smtpUrl) : null;

/** In-app notification plus optional e-mail. Never breaks the calling request. */
export async function notify(userId: ObjectId, title: string, message: string, link: string) {
  try {
    await Notifications.insertOne({ userId, title, message, link, read: false, createdAt: new Date() });
    if (!mailer) return;
    const user = await Users.findOne({ _id: userId });
    if (user)
      await mailer.sendMail({ from: env.mailFrom, to: user.email, subject: title, text: `${message}\n\n${env.clientUrl}${link}` });
  } catch (error) {
    console.error("Notification failed", error);
  }
}
