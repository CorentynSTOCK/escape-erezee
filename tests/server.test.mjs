import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const request = globalThis.fetch;
const testRoute = {
  id: "route-test",
  title: "Parcours test",
  pricePerTeam: 35,
  shopVisible: true,
  puzzles: [{ id: "puzzle-test", title: "Indice de test", question: "Première énigme" }],
};

async function fixture(t, environment = {}, codes = []) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "escape-server-test-"));
  const dataFile = path.join(dataDir, "escape-data.json");
  await writeFile(dataFile, JSON.stringify({
    activeRouteId: testRoute.id,
    routes: [testRoute],
    teams: [],
    codes,
  }));
  Object.assign(process.env, {
    DATA_DIR: dataDir,
    DISABLE_BACKGROUND_JOBS: "true",
    RENDER: "false",
    ADMIN_PASSWORD: "",
    STRIPE_SECRET_KEY: "",
    STRIPE_WEBHOOK_SECRET: "",
    RESEND_API_KEY: "",
    MAIL_FROM: "",
    ...environment,
  });
  const { startServer } = await import(`../server.mjs?test=${randomUUID()}`);
  const { server, port } = await startServer({ port: 0 });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { force: true, recursive: true });
  });
  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    dataFile,
    get: (route, options) => request(base + route, options),
    post: (route, body, headers = {}) => request(base + route, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  };
}

test("management stays closed without a password", async (t) => {
  const { post } = await fixture(t);
  const response = await post("/api/admin/login", { password: "example" });
  assert.equal(response.status, 503);
  assert.equal(response.headers.has("Set-Cookie"), false);
});

test("management sessions can be revoked independently and attempts are limited", async (t) => {
  const password = "local-test-password";
  const { base, post, get } = await fixture(t, { ADMIN_PASSWORD: password });
  assert.equal((await get("/api/data")).status, 401);
  assert.equal((await post("/api/admin/login", { password }, { Origin: "https://example.test" })).status, 403);
  assert.equal((await post("/api/admin/login", { password: "a".repeat(4096) })).status, 413);

  const firstLogin = await post("/api/admin/login", { password }, { Origin: base });
  assert.equal(firstLogin.status, 200);
  const cookieHeader = firstLogin.headers.get("set-cookie");
  assert.match(cookieHeader, /; HttpOnly; SameSite=Strict; Path=\/; Max-Age=43200/);
  const first = cookieHeader.split(";")[0];
  const secondLogin = await post("/api/admin/login", { password });
  const second = secondLogin.headers.get("set-cookie").split(";")[0];
  assert.notEqual(first, second);

  const data = await get("/api/data", { headers: { Cookie: first } });
  assert.equal(data.status, 200);
  assert.equal(data.headers.get("cache-control"), "no-store");
  assert.equal((await post("/api/admin/logout", {}, { Cookie: first })).status, 200);
  assert.equal((await get("/api/data", { headers: { Cookie: first } })).status, 401);
  assert.deepEqual(await (await get("/api/admin/session", { headers: { Cookie: second } })).json(), {
    authenticated: true,
  });

  // The earlier oversized request already consumed one attempt.
  for (let attempt = 0; attempt < 9; attempt += 1) {
    assert.equal((await post("/api/admin/login", { password: "incorrect" })).status, 401);
  }
  const limited = await post("/api/admin/login", { password });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
});

test("public assets revalidate and an existing team keeps its activation", async (t) => {
  const activationCode = "123-TST-456";
  const { post, get } = await fixture(t, {}, [
    { code: activationCode, status: "available", routeId: testRoute.id },
  ]);
  const home = await get("/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-security-policy"), /script-src 'self'/);
  assert.equal(home.headers.get("x-frame-options"), "DENY");
  assert.equal((await get("/index.html?checkout=success")).headers.get("cache-control"), "no-store");
  assert.equal((await get("/suivi.js?v=202")).status, 200);
  assert.equal((await get("/image-bank.js?v=202")).status, 200);
  assert.equal((await get("/blog/")).status, 200);
  const routePage = await get("/parcours/parcours-test.html");
  assert.equal(routePage.status, 200);
  const routePageHtml = await routePage.text();
  assert.match(routePageHtml, /35,00 € par équipe/);
  assert.match(routePageHtml, /href="\/index\.html\?parcours=route-test#shop"/);
  assert.equal((await get("/package.json")).status, 404);
  assert.equal((await get("/data/escape-data.json")).status, 404);
  const siteConfig = await (await get("/api/public/site-config")).json();
  assert.deepEqual(siteConfig.reviews, []);

  const css = await get("/styles.css", { method: "HEAD" });
  assert.equal(css.headers.get("cache-control"), "no-cache");
  assert.equal(await css.text(), "");
  const versioned = await get("/styles.css?v=202", { method: "HEAD" });
  assert.match(versioned.headers.get("cache-control"), /immutable/);

  const catalog = await get("/api/public/catalog");
  assert.equal(catalog.status, 200);
  const catalogData = await catalog.json();
  assert.equal(catalogData.routes[0].puzzles[0].question, undefined);
  assert.equal((await get("/api/public/catalog", {
    headers: { "If-None-Match": catalog.headers.get("etag") },
  })).status, 304);

  const initial = await post("/api/player/activate", { code: activationCode });
  assert.equal(initial.status, 200);
  const { team, route } = await initial.json();
  assert.equal(route.puzzles[0].question, testRoute.puzzles[0].question);
  const resumed = await post("/api/player/session", { teamId: team.id, code: activationCode });
  assert.equal(resumed.status, 200);
  assert.equal((await resumed.json()).team.id, team.id);
  const repeated = await post("/api/player/activate", { code: activationCode });
  assert.equal((await repeated.json()).team.id, team.id);
});

test("a paid Stripe session exposes stable team codes while Resend is pending", { timeout: 8000 }, async (t) => {
  const sessionId = "cs_test_escape_checkout";
  const signingSecret = "local-webhook-test";
  const session = {
    id: sessionId,
    metadata: { routeId: testRoute.id, teamCount: "2" },
    amount_total: 7000,
    customer_details: { email: "example@example.test", name: "Client test", address: { country: "BE" } },
    payment_status: "unpaid",
  };
  const stripeRequests = [];
  let emailRequests = 0;
  const emailGate = Promise.withResolvers();
  t.after(() => {
    emailGate.resolve();
    globalThis.fetch = request;
  });
  globalThis.fetch = async (input, options) => {
    const url = String(input);
    if (url.startsWith("https://api.stripe.com/v1/checkout/sessions")) {
      stripeRequests.push(options);
      return Response.json(options.method === "POST"
        ? { id: sessionId, url: "https://checkout.stripe.com/example" }
        : session);
    }
    if (url === "https://api.resend.com/emails") {
      emailRequests += 1;
      await emailGate.promise;
      return Response.json({ id: "local-test-email" });
    }
    return request(input, options);
  };
  const { base, dataFile, get, post } = await fixture(t, {
    STRIPE_SECRET_KEY: "local-stripe-test",
    STRIPE_WEBHOOK_SECRET: signingSecret,
    RESEND_API_KEY: "local-resend-test",
    MAIL_FROM: "Escape test <escape@example.test>",
  });
  const requestId = randomUUID();
  const cart = { routeId: testRoute.id, teamCount: 2, language: "nl", requestId };
  const stalePrice = await post("/api/shop/checkout", { ...cart, unitAmount: 3300 });
  assert.equal(stalePrice.status, 409);
  assert.equal((await stalePrice.json()).code, "PRICE_CHANGED");
  assert.equal(stripeRequests.length, 0);

  assert.equal((await post("/api/shop/checkout", { ...cart, unitAmount: 3500 })).status, 200);
  const parameters = new URLSearchParams(stripeRequests[0].body);
  assert.equal(stripeRequests[0].headers["Idempotency-Key"], "escape-checkout-" + requestId);
  assert.equal(parameters.get("line_items[0][quantity]"), "2");
  assert.equal(parameters.get("locale"), "nl");
  assert.equal(parameters.get("cancel_url"), base + "/index.html?lang=nl&checkout=cancel#shop");

  const statusUrl = "/api/shop/checkout-session?session_id=" + sessionId;
  const pending = await get(statusUrl);
  assert.equal(pending.status, 409);
  assert.equal((await pending.json()).code, "PAYMENT_PENDING");
  session.payment_status = "paid";
  const event = { type: "checkout.session.async_payment_succeeded", data: { object: session } };
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", signingSecret).update(`${timestamp}.${JSON.stringify(event)}`).digest("hex");
  const webhook = await post("/api/stripe/webhook", event, { "Stripe-Signature": `t=${timestamp},v1=${signature}` });
  assert.equal(webhook.status, 200);

  const confirmation = await get(statusUrl);
  assert.equal(confirmation.status, 200);
  assert.equal(confirmation.headers.get("cache-control"), "no-store");
  const order = await confirmation.json();
  assert.equal(new Set(order.activationCodes).size, 2);
  assert.equal(order.emailSent, false);
  assert.equal(order.customerEmail, undefined);
  assert.equal(order.customerAddress, undefined);
  assert.deepEqual((await (await get(statusUrl)).json()).activationCodes, order.activationCodes);

  emailGate.resolve();
  let data;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    data = JSON.parse(await readFile(dataFile, "utf8"));
    if (data.codes.every((code) => code.confirmationEmailStatus === "sent")) break;
    await delay(20);
  }
  assert.equal(emailRequests, 1);
  assert.equal(data.codes.length, 2);
  assert.ok(data.codes.every((code) => code.confirmationEmailStatus === "sent"));
});
