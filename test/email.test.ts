import assert from "node:assert/strict";
import test from "node:test";
import { renderNotice } from "../src/email/notify.js";
import { resendMailer } from "../src/email/resend.js";

test("aviso de job usa o texto da invente.ai", () => {
  const mail = renderNotice({ kind: "job_ready", to: "ana@invente.ai", jobId: "job1", link: "https://invente.ai/jobs/job1" });
  assert.equal(mail.to, "ana@invente.ai");
  assert.match(mail.subject, /invente\.ai/);
  assert.match(mail.html, /Abrir resultado/);
  assert.match(mail.html, /#08080d/);
  assert.match(mail.html, /#7960f6/);
  assert.match(mail.html, /#a38aff/);
  assert.match(mail.html, /invente-logo\.png/);
  assert.match(mail.html, /SEU ESTÚDIO CRIATIVO/);
  assert.doesNotMatch(mail.html, /#f4f1e8/);
  assert.match(mail.text, /job1/);
});

test("redefinir senha tambem serve para conta do Google", () => {
  const mail = renderNotice({ kind: "reset", to: "ana@invente.ai", link: "https://invente.ai/redefinir?token=abc" });
  assert.equal(mail.to, "ana@invente.ai");
  assert.match(mail.subject, /senha/);
  assert.match(mail.text, /Google/);
  assert.match(mail.html, /Google/);
  assert.match(mail.text, /\/redefinir\?token=abc/);
});

test("aviso de assinatura nova vai para o e-mail de cobranca", () => {
  const mail = renderNotice({
    kind: "subscription",
    to: "guilherme@wedisclaimer.com.br",
    email: "ana@invente.ai",
    plan: "Plus",
    interval: "month",
    amount: "USD 49.00",
  });
  assert.equal(mail.to, "guilherme@wedisclaimer.com.br");
  assert.match(mail.subject, /Plus/);
  assert.match(mail.text, /ana@invente.ai/);
  assert.match(mail.text, /USD 49.00/);
});

test("Resend recebe a chave e nao chama o GCP", async () => {
  let called = "";
  const mailer = resendMailer("re_test", "Invente <nao-responda@invente.ai>", async (url, init) => {
    called = String(url);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.to[0], "ana@invente.ai");
    assert.equal(body.html, "<p>oi</p>");
    assert.equal((init?.headers as Record<string, string>).authorization, "Bearer re_test");
    return new Response("{}", { status: 200 });
  });
  await mailer.send({ to: "ana@invente.ai", subject: "oi", text: "texto", html: "<p>oi</p>" });
  assert.match(called, /api\.resend\.com/);
  assert.equal(called, "https://api.resend.com/emails");
});
