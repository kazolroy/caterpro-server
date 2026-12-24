import { hashPassword } from "better-auth/crypto";
import { ObjectId } from "mongodb";
import { Accounts, Categories, closeDB, connectDB, Packages, Users } from "./config/db.js";
import type { MenuItem, Role } from "./types.js";

const img = (id: string) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1000&q=70`;
const P = {
  chafing: img("1555244162-803834f70033"), queue: img("1773409414133-9c5d141cb4c5"), spread: img("1740047602722-b4993b79e4b7"),
  chef: img("1763376360111-3597e5877517"), variety: img("1576842546422-60562b9242ae"), salads: img("1769638913559-c8c6984428fe"),
  fruits: img("1783949397986-87d4fbf2fbea"), setting: img("1511795409834-ef04bbd61622"), boxes: img("1672826979217-7156a305acf5"),
  minis: img("1633424411431-5eb8d0e96488"), cake: img("1603798125683-c3a62f748b62"), table: img("1636906227201-f3ec32645129"),
  feast: img("1666453814025-f7e8a01c1aa3"),
};

const password = (key: "ADMIN_PASSWORD" | "DEMO_PASSWORD") => {
  const value = process.env[key];
  if (!value || value.length < 8) throw new Error(`Set ${key} (8+ characters) in .env before seeding`);
  return value;
};

async function user(email: string, plain: string, name: string, role: Role, extra: object = {}) {
  const found = await Users.findOne({ email });
  if (found) return found._id;
  const _id = new ObjectId();
  const now = new Date();
  await Users.insertOne({ _id, name, email, role, status: "active", emailVerified: true, createdAt: now, updatedAt: now, ...extra });
  await Accounts.insertOne({ accountId: _id.toString(), providerId: "credential", userId: _id, password: await hashPassword(plain), createdAt: now, updatedAt: now });
  return _id;
}

await connectDB();
const adminEmail = (process.env.ADMIN_EMAIL || "admin@caterpro.com").toLowerCase();
const demo = password("DEMO_PASSWORD");
await user(adminEmail, password("ADMIN_PASSWORD"), "CaterPro Admin", "admin");
const managers = [
  await user("manager@caterpro.com", demo, "Rahim Uddin", "manager", { businessName: "Shorshe Kitchen", phone: "+8801700000001", address: "Dhanmondi, Dhaka", businessDescription: "Traditional Bengali feasts for weddings and family occasions." }),
  await user("manager2@caterpro.com", demo, "Nusrat Jahan", "manager", { businessName: "The Copper Ladle", phone: "+8801700000002", address: "Gulshan, Dhaka", businessDescription: "Modern menus for corporate events and celebrations." }),
];
await user("customer@caterpro.com", demo, "Ayesha Karim", "customer", { phone: "+8801700000003" });

const categories: Record<string, ObjectId> = {};
for (const [name, description, image] of [
  ["Wedding Catering", "Grand buffets and plated feasts for your big day.", P.setting],
  ["Corporate Catering", "Punctual lunches and refreshments for teams and conferences.", P.boxes],
  ["Birthday Party Catering", "Playful menus, cakes and finger food for every age.", P.cake],
  ["Outdoor Event Catering", "Live counters and grills for gardens, rooftops and picnics.", P.spread],
  ["Family Gathering Catering", "Home-style food that brings everyone to one table.", P.feast],
]) {
  await Categories.updateOne({ name }, { $setOnInsert: { name, description, image, createdAt: new Date() } }, { upsert: true });
  categories[name] = (await Categories.findOne({ name }))!._id;
}

type Dish = [string, MenuItem["category"], string];
const menu = (dishes: Dish[]): MenuItem[] => dishes.map(([name, category, description]) => ({ _id: new ObjectId(), name, category, description, image: "" }));
const dishes = {
  kacchi: ["Mutton Kacchi Biryani", "Main Course", "Slow-cooked aromatic rice layered with tender mutton."],
  roast: ["Chicken Roast", "Main Course", "Wedding-style roast in a rich, mildly sweet gravy."],
  polao: ["Plain Polao", "Main Course", "Fragrant chinigura rice cooked with ghee."],
  ilish: ["Shorshe Ilish", "Main Course", "Hilsa simmered in a sharp mustard sauce."],
  rezala: ["Beef Rezala", "Main Course", "Yoghurt-based curry with whole spices."],
  kabab: ["Jali Kabab", "Appetizer", "Crisp minced-beef patties with egg lace."],
  fries: ["Chicken Fingers", "Appetizer", "Crumbed strips with garlic mayonnaise."],
  soup: ["Thai Soup", "Appetizer", "Hot and sour broth with chicken and lemongrass."],
  salad: ["Garden Salad", "Side Dish", "Seasonal vegetables with a lime dressing."],
  veg: ["Mixed Vegetable", "Side Dish", "Lightly spiced seasonal vegetables."],
  firni: ["Firni", "Dessert", "Creamy ground-rice pudding served in clay cups."],
  doi: ["Mishti Doi", "Dessert", "Sweetened yoghurt set in earthen pots."],
  cake: ["Celebration Cake", "Dessert", "Vanilla sponge with fresh cream."],
  borhani: ["Borhani", "Beverage", "Spiced yoghurt drink that aids digestion."],
  coffee: ["Tea and Coffee", "Beverage", "Freshly brewed, served with milk and sugar."],
  juice: ["Fresh Juice", "Beverage", "Seasonal fruit juice."],
} satisfies Record<string, Dish>;

const d = dishes;
const packages: [string, string, number, number, number, string, string[], Dish[]][] = [
  ["Royal Wedding Feast", "Wedding Catering", 850, 100, 0, "Kacchi, roast and classic sweets for a memorable reception.", [P.chafing, P.setting, P.queue], [d.kabab, d.kacchi, d.roast, d.salad, d.firni, d.borhani]],
  ["Gaye Holud Spread", "Wedding Catering", 600, 80, 0, "A bright, festive menu for the holud evening.", [P.variety, P.table], [d.kabab, d.polao, d.roast, d.veg, d.doi, d.borhani]],
  ["Boardroom Lunch Box", "Corporate Catering", 350, 20, 1, "Neat individual boxes delivered on time to your office.", [P.boxes, P.minis], [d.polao, d.roast, d.salad, d.firni, d.juice]],
  ["Conference Day Package", "Corporate Catering", 550, 40, 1, "Refreshments and a buffet lunch for full-day events.", [P.queue, P.fruits], [d.soup, d.fries, d.polao, d.rezala, d.salad, d.coffee]],
  ["Little Stars Birthday", "Birthday Party Catering", 450, 30, 1, "Finger food, cake and juice that children love.", [P.cake, P.minis], [d.fries, d.kabab, d.cake, d.juice]],
  ["Rooftop Grill Evening", "Outdoor Event Catering", 700, 30, 1, "Live counters and salads under the open sky.", [P.spread, P.chef, P.salads], [d.soup, d.kabab, d.rezala, d.salad, d.cake, d.juice]],
  ["Sunday Family Table", "Family Gathering Catering", 500, 25, 0, "Comforting Bengali home-style favourites.", [P.feast, P.chafing], [d.polao, d.ilish, d.rezala, d.veg, d.doi, d.borhani]],
  ["Garden Picnic Basket", "Outdoor Event Catering", 400, 20, 0, "Easy-to-serve food for a relaxed day out.", [P.fruits, P.salads], [d.fries, d.polao, d.roast, d.salad, d.juice]],
];
for (const [name, category, pricePerPerson, minGuests, manager, shortDescription, images, list] of packages) {
  await Packages.updateOne(
    { name, managerId: managers[manager] },
    { $setOnInsert: {
      name, managerId: managers[manager], categoryId: categories[category], pricePerPerson, minGuests, shortDescription,
      description: `${shortDescription} Prepared fresh on the day of your event, with serving staff, crockery and clean-up arranged by our team.`,
      images, menuItems: menu(list), additionalInfo: "Delivery within Dhaka is included. Please book at least three days ahead.",
      available: true, visible: true, deletedAt: null, createdAt: new Date(), updatedAt: new Date(),
    } },
    { upsert: true },
  );
}
console.log(`Seed complete. Admin: ${adminEmail}`);
await closeDB();
