import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let dbInstance = null;

export function hashPassword(password) {
  return crypto.createHash("sha256").update(String(password)).digest("hex");
}

export function createId(prefix = "id") {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

export function parseJson(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function ensureColumn(db, table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function getDb(dbPath) {
  if (dbInstance && !dbPath) return dbInstance;
  let resolved = dbPath || process.env.WA_DB_PATH;
  if (!resolved) {
    if (process.env.NETLIFY || process.env.NODE_ENV === "production") {
      resolved = path.join("/tmp", "wa-automation.sqlite");
    } else {
      resolved = path.join(process.cwd(), "data", "wa-automation.sqlite");
    }
  }
  if (resolved !== ":memory:") {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    if (resolved.startsWith("/tmp") && !fs.existsSync(resolved)) {
      const candidates = [
        path.join(process.cwd(), "data", "wa-automation.sqlite"),
        path.join(process.cwd(), "..", "data", "wa-automation.sqlite"),
        path.resolve(fileURLToPath(new URL("../data/wa-automation.sqlite", import.meta.url))),
      ];
      const seedFile = candidates.find((f) => fs.existsSync(f));
      if (seedFile) {
        try {
          fs.copyFileSync(seedFile, resolved);
        } catch {
          // ignore copy error and let seedDefaults initialize schema
        }
      }
    }
  }
  const db = new DatabaseSync(resolved);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  initSchema(db);
  seedDefaults(db);
  if (!dbPath) dbInstance = db;
  return db;
}

export function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'agent',
      avatar_color TEXT NOT NULL DEFAULT '#10b981',
      online INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      business_name TEXT NOT NULL,
      display_phone TEXT NOT NULL,
      phone_number_id TEXT NOT NULL DEFAULT '',
      waba_id TEXT NOT NULL DEFAULT '',
      access_token TEXT NOT NULL DEFAULT '',
      verify_token TEXT NOT NULL DEFAULT 'wa_verify_token_123',
      api_version TEXT NOT NULL DEFAULT 'v21.0',
      mode TEXT NOT NULL DEFAULT 'sandbox',
      status TEXT NOT NULL DEFAULT 'CONNECTED',
      quality_rating TEXT NOT NULL DEFAULT 'HIGH',
      messaging_tier INTEGER NOT NULL DEFAULT 1000,
      opt_out_keywords TEXT NOT NULL DEFAULT 'STOP,UNSUBSCRIBE,CANCEL',
      opt_out_reply TEXT NOT NULL DEFAULT 'You have been unsubscribed from automated updates. Reply ALLOW anytime to opt back in.',
      opt_in_keywords TEXT NOT NULL DEFAULT 'ALLOW,START,SUBSCRIBE',
      opt_in_reply TEXT NOT NULL DEFAULT 'Welcome back! You are now opted in to receive WhatsApp updates.',
      welcome_message TEXT NOT NULL DEFAULT '',
      off_hours_enabled INTEGER NOT NULL DEFAULT 0,
      business_hours_json TEXT NOT NULL DEFAULT '{"start":"09:00","end":"18:00","days":[1,2,3,4,5]}',
      off_hours_message TEXT NOT NULL DEFAULT 'Thanks for messaging us! Our team is currently offline and will reply during business hours (9 AM - 6 PM).',
      profile_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      key_value TEXT UNIQUE NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      last_used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#0ea5e9',
      UNIQUE(project_id, name)
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      opted_in INTEGER NOT NULL DEFAULT 1,
      blocked INTEGER NOT NULL DEFAULT 0,
      tags_json TEXT NOT NULL DEFAULT '[]',
      attributes_json TEXT NOT NULL DEFAULT '{}',
      source TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL,
      UNIQUE(project_id, phone)
    );

    CREATE TABLE IF NOT EXISTS segments (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      filter_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      contact_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'active',
      assigned_agent_id TEXT,
      locked_by_agent_id TEXT,
      unread_count INTEGER NOT NULL DEFAULT 0,
      last_message TEXT NOT NULL DEFAULT '',
      last_message_at TEXT NOT NULL,
      last_inbound_at TEXT,
      active_flow_id TEXT,
      flow_step_id TEXT,
      flow_variables_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      contact_id TEXT NOT NULL,
      direction TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'text',
      body TEXT NOT NULL,
      template_name TEXT,
      wa_message_id TEXT,
      status TEXT NOT NULL DEFAULT 'sent',
      sender_name TEXT NOT NULL DEFAULT 'System',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS templates (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'MARKETING',
      language TEXT NOT NULL DEFAULT 'en_US',
      header_type TEXT NOT NULL DEFAULT 'NONE',
      header_text TEXT NOT NULL DEFAULT '',
      header_media_url TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      footer TEXT NOT NULL DEFAULT '',
      buttons_json TEXT NOT NULL DEFAULT '[]',
      sample_values_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'APPROVED',
      created_at TEXT NOT NULL,
      UNIQUE(project_id, name)
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'BROADCAST',
      template_id TEXT NOT NULL,
      audience_type TEXT NOT NULL DEFAULT 'all',
      audience_value TEXT NOT NULL DEFAULT '',
      variable_mapping_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'DRAFT',
      scheduled_at TEXT,
      total_count INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      delivered_count INTEGER NOT NULL DEFAULT 0,
      read_count INTEGER NOT NULL DEFAULT 0,
      replied_count INTEGER NOT NULL DEFAULT 0,
      clicked_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      sent_at TEXT
    );

    CREATE TABLE IF NOT EXISTS campaign_recipients (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      contact_id TEXT NOT NULL,
      phone TEXT NOT NULL,
      contact_name TEXT NOT NULL,
      message_id TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      error_reason TEXT,
      clicked_at TEXT,
      replied_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS flows (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL DEFAULT 'keyword_contains',
      trigger_value TEXT NOT NULL DEFAULT '',
      steps_json TEXT NOT NULL DEFAULT '[]',
      trigger_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS canned_messages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      shortcut TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      UNIQUE(project_id, shortcut)
    );

    CREATE TABLE IF NOT EXISTS journey_events (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      contact_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ecommerce_rules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      template_id TEXT NOT NULL,
      variable_mapping_json TEXT NOT NULL DEFAULT '{}',
      tag_to_apply TEXT NOT NULL DEFAULT '',
      trigger_count INTEGER NOT NULL DEFAULT 0,
      UNIQUE(project_id, event_type)
    );

    CREATE TABLE IF NOT EXISTS webhook_logs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'processed',
      created_at TEXT NOT NULL
    );
  `);

  // Safe column upgrades for existing DB files
  ensureColumn(db, "users", "online", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "projects", "quality_rating", "TEXT NOT NULL DEFAULT 'HIGH'");
  ensureColumn(db, "projects", "messaging_tier", "INTEGER NOT NULL DEFAULT 1000");
  ensureColumn(db, "projects", "opt_out_keywords", "TEXT NOT NULL DEFAULT 'STOP,UNSUBSCRIBE,CANCEL'");
  ensureColumn(db, "projects", "opt_out_reply", "TEXT NOT NULL DEFAULT 'You have been unsubscribed from automated updates. Reply ALLOW anytime to opt back in.'");
  ensureColumn(db, "projects", "opt_in_keywords", "TEXT NOT NULL DEFAULT 'ALLOW,START,SUBSCRIBE'");
  ensureColumn(db, "projects", "opt_in_reply", "TEXT NOT NULL DEFAULT 'Welcome back! You are now opted in to receive WhatsApp updates.'");
  ensureColumn(db, "projects", "welcome_message", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "projects", "off_hours_enabled", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "projects", "business_hours_json", `TEXT NOT NULL DEFAULT '{"start":"09:00","end":"18:00","days":[1,2,3,4,5]}'`);
  ensureColumn(db, "projects", "off_hours_message", "TEXT NOT NULL DEFAULT 'Thanks for messaging us! Our team is currently offline and will reply during business hours (9 AM - 6 PM).'");
  ensureColumn(db, "projects", "profile_json", "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "contacts", "blocked", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "chats", "last_inbound_at", "TEXT");
  ensureColumn(db, "chats", "active_flow_id", "TEXT");
  ensureColumn(db, "chats", "flow_step_id", "TEXT");
  ensureColumn(db, "chats", "flow_variables_json", "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "templates", "header_media_url", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "templates", "sample_values_json", "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "campaigns", "kind", "TEXT NOT NULL DEFAULT 'BROADCAST'");
  ensureColumn(db, "campaigns", "scheduled_at", "TEXT");
  ensureColumn(db, "campaigns", "replied_count", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "campaigns", "clicked_count", "INTEGER NOT NULL DEFAULT 0");
}

export function logJourneyEvent(db, projectId, contactId, eventType, title, details = {}) {
  db.prepare(
    "INSERT INTO journey_events (id, project_id, contact_id, event_type, title, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(createId("jrn"), projectId, contactId, eventType, title, JSON.stringify(details), new Date().toISOString());
}

export function seedDefaults(db) {
  const existing = db.prepare("SELECT COUNT(*) AS cnt FROM projects").get();
  if (existing.cnt === 0) {
    const now = new Date();
    const iso = (offsetMin = 0) => new Date(now.getTime() + offsetMin * 60_000).toISOString();

    const insertUser = db.prepare(
      "INSERT INTO users (id, name, email, password_hash, role, avatar_color, online, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)"
    );
    insertUser.run("usr_owner", "Aarav Patel", "admin@wa-automation.local", hashPassword("admin123"), "owner", "#10b981", iso(-1440));
    insertUser.run("usr_priya", "Priya Sharma", "priya@wa-automation.local", hashPassword("agent123"), "agent", "#6366f1", iso(-1440));
    insertUser.run("usr_rohan", "Rohan Mehta", "rohan@wa-automation.local", hashPassword("agent123"), "manager", "#f59e0b", iso(-1440));

    const projectId = "prj_default";
    db.prepare(
      `INSERT INTO projects (id, name, business_name, display_phone, phone_number_id, waba_id, access_token, verify_token, api_version, mode, status, quality_rating, messaging_tier, profile_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      projectId,
      "Acme Commerce WA",
      "Acme Commerce Pvt Ltd",
      "+91 98765 43210",
      "104928374650123",
      "209384756102938",
      "",
      "wa_verify_token_123",
      "v21.0",
      "sandbox",
      "CONNECTED",
      "HIGH",
      1000,
      JSON.stringify({
        description: "Official WhatsApp storefront & automated support for Acme Commerce.",
        vertical: "RETAIL",
        website: "https://acme.example.com",
        email: "support@acme.example.com",
        address: "Bengaluru, India",
      }),
      iso(-1440)
    );

    db.prepare(
      "INSERT INTO api_keys (id, project_id, name, key_value, active, created_at) VALUES (?, ?, ?, ?, 1, ?)"
    ).run("key_default", projectId, "Default Integration Key", "wa_live_demo_key_9a8b7c6d", iso(-1440));

    const insertTag = db.prepare("INSERT INTO tags (id, project_id, name, color) VALUES (?, ?, ?, ?)");
    insertTag.run("tag_vip", projectId, "VIP", "#8b5cf6");
    insertTag.run("tag_lead", projectId, "Hot Lead", "#f59e0b");
    insertTag.run("tag_cart", projectId, "Abandoned Cart", "#ef4444");
    insertTag.run("tag_support", projectId, "Support", "#0ea5e9");
    insertTag.run("tag_demo", projectId, "Demo Requested", "#10b981");

    const insertContact = db.prepare(
      `INSERT INTO contacts (id, project_id, name, phone, email, opted_in, blocked, tags_json, attributes_json, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    );
    insertContact.run("cnt_1", projectId, "Neha Kapoor", "919811122233", "neha@example.com", 1, JSON.stringify(["VIP", "Hot Lead"]), JSON.stringify({ city: "Mumbai", plan: "Pro", order_id: "ORD-8421" }), "whatsapp_inbound", iso(-400));
    insertContact.run("cnt_2", projectId, "Vikram Singh", "919822233344", "vikram@example.com", 1, JSON.stringify(["Abandoned Cart"]), JSON.stringify({ city: "Bengaluru", cart_value: "2499", item: "Smart Watch" }), "shopify_webhook", iso(-320));
    insertContact.run("cnt_3", projectId, "Ananya Iyer", "919833344455", "ananya@example.com", 1, JSON.stringify(["Support"]), JSON.stringify({ city: "Chennai", ticket: "TKT-109" }), "whatsapp_inbound", iso(-210));
    insertContact.run("cnt_4", projectId, "Kabir Verma", "919844455566", "kabir@example.com", 1, JSON.stringify(["Demo Requested", "Hot Lead"]), JSON.stringify({ city: "Delhi", company: "Verma Logistics" }), "csv_import", iso(-180));
    insertContact.run("cnt_5", projectId, "Meera Nair", "919855566677", "meera@example.com", 0, JSON.stringify(["VIP"]), JSON.stringify({ city: "Kochi", plan: "Enterprise" }), "manual", iso(-120));

    const insertSeg = db.prepare("INSERT INTO segments (id, project_id, name, filter_json, created_at) VALUES (?, ?, ?, ?, ?)");
    insertSeg.run("seg_opted_leads", projectId, "Opted-in Hot Leads", JSON.stringify({ opted_in: true, tag: "Hot Lead" }), iso(-300));
    insertSeg.run("seg_cart", projectId, "Cart Recovery Targets", JSON.stringify({ opted_in: true, tag: "Abandoned Cart" }), iso(-250));

    const insertChat = db.prepare(
      `INSERT INTO chats (id, project_id, contact_id, status, assigned_agent_id, locked_by_agent_id, unread_count, last_message, last_message_at, last_inbound_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertMsg = db.prepare(
      `INSERT INTO messages (id, project_id, chat_id, contact_id, direction, type, body, template_name, wa_message_id, status, sender_name, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    insertChat.run("cht_1", projectId, "cnt_1", "intervened", "usr_owner", "usr_owner", 1, "Can you share the Pro annual pricing?", iso(-15), iso(-15));
    insertMsg.run("msg_1", projectId, "cht_1", "cnt_1", "inbound", "text", "Hi! Interested in upgrading our team plan.", null, "wamid.seed1", "read", "Neha Kapoor", "{}", iso(-45));
    insertMsg.run("msg_2", projectId, "cht_1", "cnt_1", "outbound", "text", "Hello Neha! Welcome to Acme Commerce. Our bot is happy to help—let me connect you with an account specialist.", null, "wamid.seed2", "read", "Greeting Flow", "{}", iso(-44));
    insertMsg.run("msg_3", projectId, "cht_1", "cnt_1", "inbound", "text", "Can you share the Pro annual pricing?", null, "wamid.seed3", "read", "Neha Kapoor", "{}", iso(-15));

    // >24h old chat to demonstrate History / 24h session window lock
    insertChat.run("cht_2", projectId, "cnt_2", "active", null, null, 0, "Template: cart_recovery_reminder", iso(-1800), iso(-2000));
    insertMsg.run("msg_4", projectId, "cht_2", "cnt_2", "outbound", "template", "Hi Vikram, you left Smart Watch in your cart! Complete checkout in the next 2 hours for 10% off.", "cart_recovery_reminder", "wamid.seed4", "delivered", "Campaign: Weekend Cart Recovery", "{}", iso(-1800));

    insertChat.run("cht_3", projectId, "cnt_3", "requesting", "usr_priya", null, 2, "My order ORD-9921 hasn't updated tracking yet.", iso(-5), iso(-5));
    insertMsg.run("msg_5", projectId, "cht_3", "cnt_3", "inbound", "text", "Hello support", null, "wamid.seed5", "read", "Ananya Iyer", "{}", iso(-8));
    insertMsg.run("msg_6", projectId, "cht_3", "cnt_3", "inbound", "text", "My order ORD-9921 hasn't updated tracking yet.", null, "wamid.seed6", "read", "Ananya Iyer", "{}", iso(-5));

    const insertTpl = db.prepare(
      `INSERT INTO templates (id, project_id, name, category, language, header_type, header_text, header_media_url, body, footer, buttons_json, sample_values_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertTpl.run(
      "tpl_welcome",
      projectId,
      "welcome_offer",
      "MARKETING",
      "en_US",
      "TEXT",
      "Welcome to Acme Commerce!",
      "",
      "Hi {{1}}, thanks for joining us! Use code {{2}} to get 15% off your first order.",
      "Reply STOP to opt out",
      JSON.stringify([{ type: "QUICK_REPLY", text: "Claim Offer" }, { type: "URL", text: "Visit Store", url: "https://example.com", trackClicks: true }]),
      JSON.stringify({ "1": "Neha", "2": "WELCOME15" }),
      "APPROVED",
      iso(-1000)
    );
    insertTpl.run(
      "tpl_order",
      projectId,
      "order_shipped_update",
      "UTILITY",
      "en_US",
      "NONE",
      "",
      "",
      "Hello {{1}}, your order {{2}} has been shipped and is expected to arrive by {{3}}.",
      "Acme Delivery Alerts",
      JSON.stringify([{ type: "URL", text: "Track Package", url: "https://example.com/track", trackClicks: true }]),
      JSON.stringify({ "1": "Vikram", "2": "ORD-9021", "3": "Friday" }),
      "APPROVED",
      iso(-900)
    );
    insertTpl.run(
      "tpl_cart",
      projectId,
      "cart_recovery_reminder",
      "MARKETING",
      "en_US",
      "TEXT",
      "Still thinking it over?",
      "",
      "Hi {{1}}, you left {{2}} in your cart! Complete checkout in the next 2 hours for 10% off.",
      "Reply STOP to unsubscribe",
      JSON.stringify([{ type: "QUICK_REPLY", text: "Complete Order" }, { type: "URL", text: "Checkout Now", url: "https://example.com/checkout", trackClicks: true }]),
      JSON.stringify({ "1": "Vikram", "2": "Smart Watch" }),
      "APPROVED",
      iso(-800)
    );

    db.prepare(
      `INSERT INTO campaigns (id, project_id, name, kind, template_id, audience_type, audience_value, variable_mapping_json, status, total_count, sent_count, delivered_count, read_count, replied_count, clicked_count, failed_count, created_at, sent_at)
       VALUES (?, ?, ?, 'BROADCAST', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      "cmp_seed_1",
      projectId,
      "Weekend Cart Recovery",
      "tpl_cart",
      "tag",
      "Abandoned Cart",
      JSON.stringify({ "1": { field: "name", fallback: "there" }, "2": { field: "attr.item", fallback: "your items" } }),
      "SENT",
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      iso(-100),
      iso(-90)
    );

    db.prepare(
      `INSERT INTO campaign_recipients (id, campaign_id, project_id, contact_id, phone, contact_name, message_id, status, updated_at)
       VALUES (?, 'cmp_seed_1', ?, 'cnt_2', '919822233344', 'Vikram Singh', 'msg_4', 'read', ?)`
    ).run("rcp_seed_1", projectId, iso(-85));

    // Seed an active API Campaign for webhook triggers
    db.prepare(
      `INSERT INTO campaigns (id, project_id, name, kind, template_id, audience_type, audience_value, variable_mapping_json, status, total_count, sent_count, delivered_count, created_at, sent_at)
       VALUES (?, ?, 'Order Shipped API Trigger', 'API', 'tpl_order', 'api', '', '{}', 'ACTIVE', 0, 0, 0, ?, ?)`
    ).run("cmp_api_seed", projectId, iso(-500), iso(-500));

    // Seed interactive branching flow + pricing flow
    const insertFlow = db.prepare(
      `INSERT INTO flows (id, project_id, name, enabled, trigger_type, trigger_value, steps_json, trigger_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertFlow.run(
      "flw_greeting",
      projectId,
      "Interactive Welcome & Routing",
      1,
      "regex",
      "^(hi|hello|hey|start)$",
      JSON.stringify([
        { id: "st_tag", type: "add_tag", tag: "Hot Lead", nextStepId: "st_menu" },
        {
          id: "st_menu",
          type: "send_buttons",
          text: "Hi {{name}}! Welcome to Acme Commerce. How can we help today?",
          buttons: [
            { id: "btn_pricing", title: "View Pricing", nextStepId: "st_pricing" },
            { id: "btn_demo", title: "Book Demo", nextStepId: "st_demo" },
            { id: "btn_agent", title: "Talk to Agent", nextStepId: "st_agent" },
          ],
        },
        {
          id: "st_pricing",
          type: "send_text",
          text: "Our Starter plan is $29/mo and Pro is $79/mo with unlimited chatbot flows & API campaigns!",
        },
        {
          id: "st_demo",
          type: "send_text",
          text: "Awesome! We tagged your profile for a live walkthrough. A specialist will message you shortly.",
          nextStepId: "st_demo_tag",
        },
        { id: "st_demo_tag", type: "add_tag", tag: "Demo Requested" },
        { id: "st_agent", type: "request_intervention", text: "Connecting you to a live agent right now..." },
      ]),
      14,
      iso(-700)
    );
    insertFlow.run(
      "flw_pricing",
      projectId,
      "Pricing Auto-Responder",
      1,
      "keyword_contains",
      "pricing",
      JSON.stringify([
        { id: "st_3", type: "send_text", text: "Our Starter plan starts at $29/mo and Pro is $79/mo with unlimited automation flows. Want a live demo?", nextStepId: "st_4" },
        { id: "st_4", type: "intervene", note: "Escalated to sales queue" },
      ]),
      7,
      iso(-600)
    );

    const insertCanned = db.prepare("INSERT INTO canned_messages (id, project_id, shortcut, title, body) VALUES (?, ?, ?, ?, ?)");
    insertCanned.run("can_1", projectId, "/welcome", "Warm Greeting", "Hi {{name}}, thanks for reaching out! How can I help you today?");
    insertCanned.run("can_2", projectId, "/pricing", "Plan Breakdown", "Our Pro plan is $79/mo (billed annually) and includes 5 team agents, unlimited flows, and Meta Cloud API support.");
    insertCanned.run("can_3", projectId, "/resolve", "Closing Ticket", "Glad we could help! Marking this conversation resolved—feel free to message anytime.");

    db.prepare(
      "INSERT INTO webhook_logs (id, project_id, event_type, payload_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("wh_seed_1", projectId, "messages.inbound", JSON.stringify({ from: "919833344455", text: "My order ORD-9921 hasn't updated tracking yet.", mode: "sandbox" }), "processed", iso(-5));
  }

  // Ensure default project has API key, ecommerce rules, and seed journey events if upgrading
  const prj = db.prepare("SELECT id FROM projects WHERE id = 'prj_default'").get();
  if (prj) {
    const keyCnt = db.prepare("SELECT COUNT(*) AS c FROM api_keys WHERE project_id = 'prj_default'").get().c;
    if (keyCnt === 0) {
      db.prepare("INSERT INTO api_keys (id, project_id, name, key_value, active, created_at) VALUES (?, 'prj_default', 'Default Integration Key', 'wa_live_demo_key_9a8b7c6d', 1, ?)").run(createId("key"), new Date().toISOString());
    }
    const ecomCnt = db.prepare("SELECT COUNT(*) AS c FROM ecommerce_rules WHERE project_id = 'prj_default'").get().c;
    if (ecomCnt === 0) {
      const insEcom = db.prepare("INSERT INTO ecommerce_rules (id, project_id, event_type, enabled, template_id, variable_mapping_json, tag_to_apply) VALUES (?, 'prj_default', ?, 1, ?, ?, ?)");
      insEcom.run("ecom_cart", "abandoned_cart", "tpl_cart", JSON.stringify({ "1": { field: "name", fallback: "there" }, "2": { field: "attr.item", fallback: "your items" } }), "Abandoned Cart");
      insEcom.run("ecom_order", "order_shipped", "tpl_order", JSON.stringify({ "1": { field: "name", fallback: "Customer" }, "2": { field: "attr.order_id", fallback: "your order" }, "3": { field: "attr.eta", fallback: "2-3 business days" } }), "Order Shipped");
    }
    const jrnCnt = db.prepare("SELECT COUNT(*) AS c FROM journey_events WHERE project_id = 'prj_default'").get().c;
    if (jrnCnt === 0) {
      logJourneyEvent(db, "prj_default", "cnt_1", "contact_created", "Contact joined via WhatsApp Inbound");
      logJourneyEvent(db, "prj_default", "cnt_1", "flow_triggered", "Triggered Interactive Welcome & Routing");
      logJourneyEvent(db, "prj_default", "cnt_2", "campaign_sent", "Sent campaign: Weekend Cart Recovery");
      logJourneyEvent(db, "prj_default", "cnt_3", "requesting_agent", "Chat entered Requesting queue");
    }
  }
}
