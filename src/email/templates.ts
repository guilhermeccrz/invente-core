export type RenderedMail = { subject: string; text: string; html: string };

const LOGO = "https://www.invente.ai/invente-logo.png";

export function verifyTemplate(link: string): RenderedMail {
  return layout({
    subject: "Confirme seu e-mail na invente.ai",
    eyebrow: "SEU ESTÚDIO CRIATIVO",
    title: "Confirme seu e-mail",
    text: `Confirme seu e-mail para entrar na invente.ai:\n${link}\n\nSe você não pediu isso, ignore esta mensagem.`,
    paragraphs: ["Falta um passo para entrar no seu espaço criativo. O link expira em 24 horas."],
    action: "Confirmar e-mail",
    link,
    footnote: "Se você não criou uma conta, ignore este e-mail.",
  });
}

export function resetTemplate(link: string): RenderedMail {
  return layout({
    subject: "Redefina sua senha na invente.ai",
    eyebrow: "SEU ESTÚDIO CRIATIVO",
    title: "Escolha uma senha nova",
    text: `Para escolher uma senha nova, abra:\n${link}\n\nSe você entrou com Google, este link cria a primeira senha. O link expira em uma hora.`,
    paragraphs: ["Recebemos um pedido para redefinir a senha da sua conta. Se você entrou com Google, este link cria a primeira senha. O link expira em uma hora."],
    action: "Redefinir senha",
    link,
    footnote: "Se você não pediu isso, ignore este e-mail.",
  });
}

export function subscriptionTemplate(input: { email: string; plan: string; interval: string; amount: string }): RenderedMail {
  const cycle = input.interval === "year" ? "anual" : "mensal";
  return layout({
    subject: `Nova assinatura na invente.ai: ${input.plan}`,
    eyebrow: "ASSINATURA",
    title: "Nova assinatura paga",
    text: `Uma assinatura nova foi paga.\nConta: ${input.email}\nPlano: ${input.plan} ${cycle}\nValor: ${input.amount}`,
    paragraphs: [`Conta: ${input.email}`, `Plano: ${input.plan} ${cycle}`, `Valor: ${input.amount}`],
    footnote: "Este aviso sai quando o Stripe confirma o primeiro pagamento da assinatura.",
  });
}

export function jobReadyTemplate(jobId: string, link: string): RenderedMail {
  return layout({
    subject: "Sua geração na invente.ai está pronta",
    eyebrow: "SEU ESTÚDIO CRIATIVO",
    title: "Sua geração está pronta",
    text: `O job ${jobId} terminou.\nAbra o resultado:\n${link}`,
    paragraphs: [`O job ${jobId} terminou e já está na sua galeria.`],
    action: "Abrir resultado",
    link,
    footnote: "O link da imagem ou do vídeo na API vale 15 minutos. A galeria gera outro quando você abrir de novo.",
  });
}

export function jobFailedTemplate(jobId: string, reason: string): RenderedMail {
  const safe = reason.replace(/[<>&]/g, "");
  return layout({
    subject: "Não conseguimos concluir sua geração na invente.ai",
    eyebrow: "SEU ESTÚDIO CRIATIVO",
    title: "A geração não foi concluída",
    text: `O job ${jobId} não foi concluído.\nMotivo: ${reason}\n\nOs créditos desta tentativa voltam para o saldo.`,
    paragraphs: [`O job ${jobId} não foi concluído.`, `Motivo: ${safe}.`, "Os créditos desta tentativa voltam para o saldo."],
    footnote: "Se o problema continuar, responda este e-mail.",
  });
}

function layout(input: { subject: string; eyebrow: string; title: string; text: string; paragraphs: string[]; action?: string; link?: string; footnote: string }): RenderedMail {
  const button = input.action && input.link
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 0"><tr><td align="center" bgcolor="#7960f6" style="border-radius:9px;background:#7960f6;background-image:linear-gradient(115deg,#7960f6,#a357e9)"><a href="${escapeAttr(input.link)}" style="display:block;padding:14px 16px;font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:700;line-height:1.2;color:#ffffff;text-decoration:none">${escapeHtml(input.action)}</a></td></tr></table><p style="margin:14px 0 0;word-break:break-all;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.5;color:#a38aff;text-align:center"><a href="${escapeAttr(input.link)}" style="color:#a38aff;text-decoration:none">${escapeHtml(input.link)}</a></p>`
    : "";
  const paragraphs = input.paragraphs.map((paragraph) => `<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#aaa6b5;text-align:center">${escapeHtml(paragraph)}</p>`).join("");
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head><body style="margin:0;padding:0;background:#08080d;color:#f6f4fb"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#08080d" style="background:#08080d;background-image:radial-gradient(ellipse at 50% 10%,rgba(99,69,218,.18),transparent 40rem)"><tr><td align="center" style="padding:48px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#111019" style="max-width:430px;background:#111019;border:1px solid rgba(255,255,255,.1);border-radius:18px"><tr><td style="padding:30px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:0 0 20px"><table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr><td valign="middle" style="padding:0 9px 0 0"><img src="${LOGO}" width="42" height="42" alt="" style="display:block;border:0"></td><td valign="middle" style="font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:700;letter-spacing:-.8px;color:#f6f4fb;white-space:nowrap">invente<span style="color:#a38aff">.</span>ai</td></tr></table></td></tr><tr><td align="center"><p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:9px;font-weight:700;letter-spacing:1.7px;text-transform:uppercase;color:#a38aff">${escapeHtml(input.eyebrow)}</p><h1 style="margin:0 0 9px;font-family:Arial,Helvetica,sans-serif;font-size:30px;line-height:1.15;font-weight:700;letter-spacing:-1.2px;color:#f6f4fb;text-align:center">${escapeHtml(input.title)}</h1>${paragraphs}${button}<p style="margin:22px 0 0;padding-top:13px;border-top:1px solid rgba(255,255,255,.1);font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:1.5;color:#777382;text-align:center">${escapeHtml(input.footnote)}</p></td></tr></table></td></tr></table></td></tr></table></body></html>`;
  return { subject: input.subject, text: input.text, html };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char] || char);
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}
