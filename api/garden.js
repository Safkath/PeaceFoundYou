import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { Pool } from "@neondatabase/serverless";

const MAX_BODY_BYTES = 12_000;
const MAX_LETTER_LENGTH = 2_000;
const PAGE_SIZE = 30;
const PLANT_TYPES = new Set(["seed", "flower", "sapling", "tree", "clover"]);
const PLANT_LABELS = {
  seed: "Seed",
  flower: "Flower",
  sapling: "Sapling",
  tree: "Tree",
  clover: "Clover"
};
let pool;
let schemaPromise;

function getPool() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured.");
  if (!pool) pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  return pool;
}

async function ensureSchema() {
  if (!schemaPromise) {
    const database = getPool();
    schemaPromise = (async () => {
      await database.query(`
        CREATE TABLE IF NOT EXISTS pfy_garden_letters (
          id text PRIMARY KEY,
          body varchar(2000) NOT NULL,
          is_public boolean NOT NULL DEFAULT false,
          status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
          plant_type text CHECK (plant_type IS NULL OR plant_type IN ('seed', 'flower', 'sapling', 'tree', 'clover')),
          plant_id text,
          created_at timestamptz NOT NULL DEFAULT now(),
          reviewed_at timestamptz
        )
      `);
      await database.query(`
        CREATE TABLE IF NOT EXISTS pfy_garden_plants (
          id text PRIMARY KEY,
          plant_type text NOT NULL CHECK (plant_type IN ('seed', 'flower', 'sapling', 'tree', 'clover')),
          planted_at timestamptz NOT NULL DEFAULT now(),
          letter_id text REFERENCES pfy_garden_letters(id),
          inspired_by_letter_id text REFERENCES pfy_garden_letters(id)
        )
      `);
      await database.query("ALTER TABLE pfy_garden_plants DROP CONSTRAINT IF EXISTS pfy_garden_plants_check");
      await database.query("ALTER TABLE pfy_garden_plants DROP CONSTRAINT IF EXISTS pfy_garden_plants_has_origin");
      await database.query(`
        CREATE TABLE IF NOT EXISTS pfy_garden_rate_limits (
          rate_key text NOT NULL,
          occurred_at timestamptz NOT NULL DEFAULT now()
        )
      `);
      await database.query("CREATE INDEX IF NOT EXISTS pfy_garden_public_letters_idx ON pfy_garden_letters (created_at, id) WHERE status = 'approved' AND is_public = true");
      await database.query("CREATE INDEX IF NOT EXISTS pfy_garden_pending_letters_idx ON pfy_garden_letters (created_at, id) WHERE status = 'pending'");
      await database.query("CREATE INDEX IF NOT EXISTS pfy_garden_plants_time_idx ON pfy_garden_plants (planted_at, id)");
      await database.query("CREATE INDEX IF NOT EXISTS pfy_garden_plants_letter_idx ON pfy_garden_plants (letter_id)");
      await database.query("CREATE INDEX IF NOT EXISTS pfy_garden_plants_inspired_idx ON pfy_garden_plants (inspired_by_letter_id)");
      await database.query("CREATE INDEX IF NOT EXISTS pfy_garden_rate_limits_key_time_idx ON pfy_garden_rate_limits (rate_key, occurred_at)");
    })();
  }
  try {
    await schemaPromise;
  } catch (error) {
    schemaPromise = null;
    throw error;
  }
}

function sendError(res, status, message, headers = {}) {
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  return res.status(status).json({ error: message });
}

function getQuery(req, name) {
  const parsed = req.query?.[name];
  if (typeof parsed === "string") return parsed;
  return new URL(req.url || "/", "http://localhost").searchParams.get(name) || "";
}

function getBody(req) {
  const body = req.body;
  if (body && typeof body === "object" && !Buffer.isBuffer(body)) {
    if (Buffer.byteLength(JSON.stringify(body), "utf8") > MAX_BODY_BYTES) {
      const error = new Error("The letter is too long to send.");
      error.status = 413;
      throw error;
    }
    return body;
  }
  if (typeof body === "string" || Buffer.isBuffer(body)) {
    const raw = Buffer.isBuffer(body) ? body.toString("utf8") : body;
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
      const error = new Error("The letter is too long to send.");
      error.status = 413;
      throw error;
    }
    try {
      return JSON.parse(raw);
    } catch {
      const error = new Error("The request must contain valid JSON.");
      error.status = 400;
      throw error;
    }
  }
  const error = new Error("The request must contain valid JSON.");
  error.status = 400;
  throw error;
}

function getVisitorHash(req, res) {
  const secret = process.env.COMMENT_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("COMMENT_SESSION_SECRET must contain at least 32 characters.");
  const cookie = String(req.headers.cookie || "").split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("pfy_garden="))
    ?.slice("pfy_garden=".length);
  const match = cookie && cookie.match(/^([a-f0-9]{64})\.([a-f0-9]{64})$/);
  let token = match && match[1];
  if (match) {
    const supplied = Buffer.from(match[2], "hex");
    const expected = Buffer.from(createHmac("sha256", secret).update(token).digest("hex"), "hex");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) token = null;
  }
  if (!token) {
    token = randomBytes(32).toString("hex");
    const signature = createHmac("sha256", secret).update(token).digest("hex");
    const secure = process.env.VERCEL_ENV ? "; Secure" : "";
    res.setHeader("Set-Cookie", `pfy_garden=${token}.${signature}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`);
  }
  return createHmac("sha256", secret).update(`garden-visitor:${token}`).digest("hex");
}

function getIpHash(req) {
  const secret = process.env.COMMENT_SESSION_SECRET;
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",").map((part) => part.trim()).filter(Boolean);
  const address = String(req.headers["x-real-ip"] || forwarded.at(-1) || "unknown").slice(0, 100);
  return createHmac("sha256", secret).update(`garden-ip:${address}`).digest("hex");
}

function assertSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || String(req.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site") {
    const error = new Error("A same-origin request is required.");
    error.status = 403;
    throw error;
  }
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    const error = new Error("Request origin is not allowed.");
    error.status = 403;
    throw error;
  }
  const host = String(req.headers.host || "").toLowerCase();
  if (parsed.host.toLowerCase() !== host || !["http:", "https:"].includes(parsed.protocol)) {
    const error = new Error("Request origin is not allowed.");
    error.status = 403;
    throw error;
  }
}

function validatePlantType(value, optional = false) {
  if (optional && (value === undefined || value === null || value === "")) return null;
  if (typeof value !== "string" || !PLANT_TYPES.has(value)) {
    const error = new Error("Choose one of the garden's plant types.");
    error.status = 400;
    throw error;
  }
  return value;
}

function inspectLetter(value) {
  if (typeof value !== "string") return { error: "Write a letter before sending it." };
  const body = value.replace(/\u0000/g, "").trim();
  if (!body || Array.from(body).length > MAX_LETTER_LENGTH) {
    return { error: `Letters must be between 1 and ${MAX_LETTER_LENGTH} characters.` };
  }
  const personalDetails = [
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
    /\b(?:https?:\/\/|www\.)\S+/i,
    /\b(?:\+?\d[\s().-]*){8,}\b/,
    /\b\d{1,6}\s+(?:[\p{L}0-9.'-]+\s+){0,4}(?:street|st|road|rd|avenue|ave|boulevard|blvd|lane|ln|drive|dr|court|ct)\b/iu
  ];
  if (personalDetails.some((pattern) => pattern.test(body))) {
    return { error: "Please remove links and personal contact or address details before sending." };
  }
  return { body };
}

function requireModerationSecret(req) {
  const expectedValue = process.env.GARDEN_MODERATION_SECRET;
  const authorization = String(req.headers.authorization || "");
  const suppliedValue = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!expectedValue || expectedValue.length < 32 || !suppliedValue) {
    const error = new Error("The private review path is not configured or the keeper key is incorrect.");
    error.status = 403;
    throw error;
  }
  const expected = createHmac("sha256", "peacefoundyou-garden-review").update(expectedValue).digest();
  const supplied = createHmac("sha256", "peacefoundyou-garden-review").update(suppliedValue).digest();
  if (!timingSafeEqual(expected, supplied)) {
    const error = new Error("The private review path is not configured or the keeper key is incorrect.");
    error.status = 403;
    throw error;
  }
}

async function enforceRateLimit(client, keys, maximum, windowMs) {
  const now = new Date();
  await client.query("DELETE FROM pfy_garden_rate_limits WHERE occurred_at < $1", [new Date(now.getTime() - 24 * 60 * 60 * 1000)]);
  for (const key of [...new Set(keys)].sort()) {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`garden-rate:${key}`]);
    const result = await client.query(
      "SELECT count(*)::int AS count FROM pfy_garden_rate_limits WHERE rate_key = $1 AND occurred_at > $2",
      [key, new Date(now.getTime() - windowMs)]
    );
    if (result.rows[0].count >= maximum) {
      const error = new Error("The garden needs a quiet moment before another visit. Please try again later.");
      error.status = 429;
      throw error;
    }
  }
  for (const key of [...new Set(keys)]) {
    await client.query("INSERT INTO pfy_garden_rate_limits (rate_key, occurred_at) VALUES ($1, $2)", [key, now]);
  }
}

async function beginTransaction() {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    return client;
  } catch (error) {
    client.release();
    throw error;
  }
}

const publicPlantSelect = `
  SELECT p.id, p.plant_type AS "plantType", p.planted_at AS "plantedAt",
    CASE WHEN direct.id IS NOT NULL AND direct.is_public THEN direct.id ELSE NULL END AS "letterId",
    CASE WHEN direct.id IS NOT NULL AND direct.status = 'approved' AND direct.is_public
      THEN direct.id WHEN inspired.id IS NOT NULL THEN inspired.id ELSE NULL END AS "thoughtLetterId",
    CASE WHEN direct.id IS NOT NULL AND direct.status = 'approved' AND direct.is_public
      THEN direct.body WHEN inspired.id IS NOT NULL THEN inspired.body ELSE NULL END AS "thoughtText",
    CASE WHEN direct.id IS NOT NULL AND direct.status = 'approved' AND direct.is_public
      THEN direct.created_at WHEN inspired.id IS NOT NULL THEN inspired.created_at ELSE NULL END AS "thoughtCreatedAt",
    CASE WHEN direct.id IS NOT NULL THEN 'letter'
      WHEN p.inspired_by_letter_id IS NOT NULL THEN 'inspired' ELSE 'garden' END AS source,
    CASE WHEN EXTRACT(EPOCH FROM (now() - p.planted_at)) >=
      CASE p.plant_type WHEN 'seed' THEN 86400 WHEN 'flower' THEN 43200 WHEN 'sapling' THEN 259200 WHEN 'tree' THEN 604800 ELSE 64800 END
      THEN 'grown' ELSE 'growing' END AS stage
  FROM pfy_garden_plants p
  LEFT JOIN pfy_garden_letters direct ON direct.id = p.letter_id AND direct.status = 'approved'
  LEFT JOIN pfy_garden_letters inspired ON inspired.id = p.inspired_by_letter_id AND inspired.status = 'approved' AND inspired.is_public = true
`;

async function handlePlants(req, res) {
  const mode = getQuery(req, "mode") || "plants";
  await ensureSchema();
  if (mode === "plant") {
    const id = getQuery(req, "id");
    if (!/^[a-f0-9-]{36}$/i.test(id)) return sendError(res, 400, "A valid plant id is required.");
    const result = await getPool().query(`${publicPlantSelect} WHERE p.id = $1`, [id]);
    if (!result.rows.length) return sendError(res, 404, "That plant could not be found.");
    return res.status(200).json({ plant: result.rows[0] });
  }
  if (mode !== "plants") return sendError(res, 400, "Choose a garden path.");
  const pageValue = getQuery(req, "page") || "0";
  if (!/^\d{1,6}$/.test(pageValue) || Number(pageValue) > 100_000) {
    return sendError(res, 400, "That garden page could not be found.");
  }
  const page = Number(pageValue);
  const [plants, count] = await Promise.all([
    getPool().query(
      `${publicPlantSelect} ORDER BY p.planted_at ASC, p.id ASC LIMIT $1 OFFSET $2`,
      [PAGE_SIZE + 1, page * PAGE_SIZE]
    ),
    page === 0 ? getPool().query("SELECT count(*)::int AS count FROM pfy_garden_plants") : Promise.resolve(null)
  ]);
  const hasMore = plants.rows.length > PAGE_SIZE;
  const items = plants.rows.slice(0, PAGE_SIZE);
  const total = count ? count.rows[0].count : null;
  return res.status(200).json({ plants: items, nextPage: hasMore ? page + 1 : null, total });
}

async function handleGallery(req, res) {
  const pageValue = getQuery(req, "page") || "0";
  if (!/^\d{1,6}$/.test(pageValue) || Number(pageValue) > 100_000) {
    return sendError(res, 400, "That letter page could not be found.");
  }
  const page = Number(pageValue);
  const sort = getQuery(req, "sort") || "newest";
  if (!["newest", "oldest"].includes(sort)) return sendError(res, 400, "Choose newest or oldest letters.");
  await ensureSchema();
  const result = await getPool().query(
    `SELECT l.id, l.body AS text, l.created_at AS "createdAt",
       p.id AS "plantId", p.plant_type AS "plantType"
     FROM pfy_garden_letters l
     LEFT JOIN pfy_garden_plants p ON p.id = l.plant_id
     WHERE l.status = 'approved' AND l.is_public = true
     ORDER BY l.created_at ${sort === "newest" ? "DESC" : "ASC"}, l.id ${sort === "newest" ? "DESC" : "ASC"}
     LIMIT $1 OFFSET $2`,
    [PAGE_SIZE + 1, page * PAGE_SIZE]
  );
  const hasMore = result.rows.length > PAGE_SIZE;
  return res.status(200).json({
    letters: result.rows.slice(0, PAGE_SIZE),
    nextPage: hasMore ? page + 1 : null
  });
}

async function handleSubmit(req, res) {
  assertSameOrigin(req);
  const input = getBody(req);
  if (!input || typeof input !== "object" || Array.isArray(input) || input.action !== "letter") {
    return sendError(res, 400, "The letter could not be understood.");
  }
  const checked = inspectLetter(input.text);
  if (checked.error) return sendError(res, 400, checked.error);
  if (typeof input.isPublic !== "boolean") return sendError(res, 400, "Choose whether the letter may be shared publicly.");
  const plantType = validatePlantType(input.plantType, true);
  const visitorHash = getVisitorHash(req, res);
  const ipHash = getIpHash(req);
  await ensureSchema();
  const client = await beginTransaction();
  try {
    await enforceRateLimit(
      client,
      [`letter:visitor:${visitorHash}`, `letter:ip:${ipHash}`],
      5,
      24 * 60 * 60 * 1000
    );
    const id = randomUUID();
    await client.query(
      "INSERT INTO pfy_garden_letters (id, body, is_public, status, plant_type) VALUES ($1, $2, $3, 'pending', $4)",
      [id, checked.body, input.isPublic, plantType]
    );
    await client.query("COMMIT");
    return res.status(202).json({ status: "pending", message: "Your letter is resting privately until a garden keeper reviews it." });
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function handlePlant(req, res) {
  assertSameOrigin(req);
  const input = getBody(req);
  if (!input || typeof input !== "object" || Array.isArray(input) || input.action !== "plant") {
    return sendError(res, 400, "The planting could not be understood.");
  }
  const letterId = typeof input.letterId === "string" ? input.letterId : null;
  if (letterId && !/^[a-f0-9-]{36}$/i.test(letterId)) {
    return sendError(res, 400, "Choose a valid public letter to plant beside.");
  }
  const isInspired = Boolean(letterId);
  const plantType = validatePlantType(input.plantType);
  const visitorHash = getVisitorHash(req, res);
  const ipHash = getIpHash(req);
  await ensureSchema();
  const client = await beginTransaction();
  try {
    await enforceRateLimit(
      client,
      [`plant:visitor:${visitorHash}`, `plant:ip:${ipHash}`],
      isInspired ? 20 : 10,
      24 * 60 * 60 * 1000
    );
    if (letterId) {
      const letter = await client.query(
        "SELECT id FROM pfy_garden_letters WHERE id = $1 AND status = 'approved' AND is_public = true",
        [letterId]
      );
      if (!letter.rowCount) {
        await client.query("ROLLBACK");
        return sendError(res, 404, "That public letter could not be found.");
      }
    }
    const id = randomUUID();
    await client.query(
      "INSERT INTO pfy_garden_plants (id, plant_type, inspired_by_letter_id) VALUES ($1, $2, $3)",
      [id, plantType, letterId]
    );
    await client.query("COMMIT");
    return res.status(201).json({ plant: { id, plantType, source: letterId ? "inspired" : "garden" } });
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function handleReview(req, res) {
  requireModerationSecret(req);
  await ensureSchema();
  if (req.method === "GET") {
    const result = await getPool().query(
      "SELECT id, body AS text, is_public AS \"isPublic\", plant_type AS \"plantType\", created_at AS \"createdAt\" FROM pfy_garden_letters WHERE status = 'pending' ORDER BY created_at ASC, id ASC LIMIT 50"
    );
    return res.status(200).json({ letters: result.rows });
  }
  const input = getBody(req);
  if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.id !== "string" || !/^[a-f0-9-]{36}$/i.test(input.id) || !["approved", "rejected"].includes(input.status)) {
    return sendError(res, 400, "Choose a pending letter and approve or reject it.");
  }
  const client = await beginTransaction();
  try {
    const result = await client.query(
      "SELECT id, is_public, plant_type FROM pfy_garden_letters WHERE id = $1 AND status = 'pending' FOR UPDATE",
      [input.id]
    );
    if (!result.rowCount) {
      await client.query("ROLLBACK");
      return sendError(res, 404, "That letter is no longer waiting for review.");
    }
    const letter = result.rows[0];
    let plantId = null;
    if (input.status === "approved" && letter.plant_type) {
      plantId = randomUUID();
      await client.query(
        "INSERT INTO pfy_garden_plants (id, plant_type, letter_id) VALUES ($1, $2, $3)",
        [plantId, letter.plant_type, letter.id]
      );
    }
    await client.query(
      "UPDATE pfy_garden_letters SET status = $2, plant_id = $3, reviewed_at = now() WHERE id = $1",
      [letter.id, input.status, plantId]
    );
    await client.query("COMMIT");
    return res.status(200).json({ status: input.status, plantId });
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");

  if (req.method === "GET") {
    try {
      if (getQuery(req, "mode") === "review") return await handleReview(req, res);
      if (getQuery(req, "mode") === "gallery") return await handleGallery(req, res);
      getVisitorHash(req, res);
      return await handlePlants(req, res);
    } catch (error) {
      if (error.status) return sendError(res, error.status, error.message);
      console.error("PeaceFoundYou garden GET failed:", error);
      return sendError(res, 503, "The garden is taking a quiet moment. Please try again later.");
    }
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return sendError(res, 405, "Method not allowed.");
  }
  try {
    if (getQuery(req, "mode") === "review") return await handleReview(req, res);
    const input = req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)
      ? req.body
      : getBody(req);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return sendError(res, 400, "The request could not be understood.");
    }
    if (input.action === "plant") return await handlePlant(req, res);
    return await handleSubmit(req, res);
  } catch (error) {
    if (error.status) return sendError(res, error.status, error.message);
    console.error("PeaceFoundYou garden POST failed:", error);
    return sendError(res, 503, "The garden could not receive that just now. Please try again later.");
  }
}
