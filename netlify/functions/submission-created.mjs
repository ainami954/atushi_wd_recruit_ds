/**
 * Netlify Forms → 整形済みHTMLメール通知テンプレート（Resend使用）
 *
 * ・ファイル名は必ず「submission-created.mjs」のままにしてください。
 *   この名前だとNetlifyがフォーム送信（スパム判定後）のたびに自動で実行します。
 * ・案件ごとに変えるのは、下の CONFIG と環境変数（README参照）だけです。
 */

// ============================================================
// 案件ごとに変える設定
// ============================================================
const CONFIG = {
  // メールに表示するサイト名（SITE_NAME は Netlify の予約語なので環境変数にしない）
  siteName: "Akira Inami Web Design",

  // フォーム項目の表示名（name属性 → メールに出す日本語ラベル）
  // ここにない項目は name属性の値がそのまま表示されます
  labels: {
    name: "お名前",
    shop: "お店の名前・屋号",
    email: "メールアドレス",
    instagram: "InstagramのID",
    reply: "ご希望の返信方法",
    type: "ご相談の種類",
    industry: "業種",
    timing: "公開したい時期",
    message: "ご相談内容",
    agree: "個人情報の取り扱い",
  },

  // 表示順（ここにない項目はフォームの並び順で後ろに続きます）
  order: ["name", "shop", "email", "instagram", "reply", "type", "industry", "timing", "message", "agree"],

  // メールに載せない項目
  hidden: ["form-name", "bot-field", "ip", "user_agent", "referrer"],

  // 「返信」ボタンの宛先にする項目 / 件名に差し込むお名前の項目
  emailField: "email",
  nameField: "name",

  // フォームごとの件名（キーはフォームの name属性）
  // {name} = お名前、{site} = サイト名、{form} = フォーム名 に置き換わります
  subjects: {
    contact: "【お問い合わせ】{name} 様より",
    reservation: "【ご予約】{name} 様より",
    default: "【{site}】フォームから送信がありました",
  },

  // メールの色（お店のブランドカラーに合わせる）
  accentColor: "#293e53",

  // 送信者への自動返信（環境変数 AUTO_REPLY=true のときだけ送信）
  autoReply: {
    subject: "【{site}】お問い合わせありがとうございます",
    intro:
      "{name} 様\n\nこのたびはお問い合わせいただき、ありがとうございます。\n以下の内容で受け付けました。内容を確認のうえ、担当者よりご連絡いたします。",
    outro:
      "※このメールは送信専用アドレスから自動でお送りしています。\n※お心当たりのない場合は、お手数ですがこのメールを破棄してください。",
  },
};

// ============================================================
// ここから下は通常は変更不要
// ============================================================

export const handler = async (event) => {
  let payload;
  try {
    payload = JSON.parse(event.body).payload;
  } catch {
    console.error("payloadを読み取れませんでした");
    return { statusCode: 400, body: "bad payload" };
  }

  const env = readEnv();
  const data = payload.data || {};
  const formName = payload.form_name || data["form-name"] || "form";
  const fields = buildFields(payload);
  const senderName = text(data[CONFIG.nameField]) || "（お名前なし）";
  const senderEmail = text(data[CONFIG.emailField]);
  const replyTo = isEmail(senderEmail) ? senderEmail : undefined;

  const vars = { name: senderName, site: env.siteName, form: formName };
  const receivedAt = formatDate(payload.created_at);

  // ---- 管理者（お店）への通知 ----
  const subjectTpl = CONFIG.subjects[formName] || CONFIG.subjects.default;
  await sendMail(env, {
    to: env.mailTo,
    subject: fill(subjectTpl, vars),
    reply_to: replyTo,
    html: renderHtml({
      heading: "ホームページから送信がありました",
      lead: `${env.siteName} の「${formName}」フォームに新しい送信があります。${
        replyTo ? "このメールに返信すると、送信者に直接届きます。" : ""
      }`,
      fields,
      meta: [`受信日時：${receivedAt}`, `フォーム：${formName}`],
    }),
    text: renderText({
      heading: `【${env.siteName}】フォーム送信（${formName}）`,
      fields,
      footer: `受信日時：${receivedAt}`,
    }),
  });

  // ---- 送信者への自動返信（任意）----
  // 失敗しても管理者への通知には影響させない
  if (env.autoReply && replyTo) {
    try {
      const intro = fill(CONFIG.autoReply.intro, vars);
      const outro = fill(CONFIG.autoReply.outro, vars);
      await sendMail(env, {
        to: [replyTo],
        subject: fill(CONFIG.autoReply.subject, vars),
        html: renderHtml({ heading: env.siteName, lead: intro, fields, meta: [outro] }),
        text: renderText({ heading: intro, fields, footer: `${outro}\n\n${env.siteName}` }),
      });
    } catch (err) {
      console.error("自動返信の送信に失敗:", err.message);
    }
  }

  return { statusCode: 200, body: "ok" };
};

// ---------- 環境変数 ----------
function readEnv() {
  const required = ["RESEND_API_KEY", "MAIL_FROM", "MAIL_TO"];
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length) throw new Error(`環境変数が未設定です: ${missing.join(", ")}`);
  return {
    apiKey: process.env.RESEND_API_KEY,
    mailFrom: process.env.MAIL_FROM,
    mailTo: process.env.MAIL_TO.split(",").map((s) => s.trim()).filter(Boolean),
    siteName: CONFIG.siteName,
    autoReply: process.env.AUTO_REPLY === "true",
  };
}

// ---------- 項目の整理 ----------
function buildFields(payload) {
  const data = payload.data || {};
  // ordered_human_fields があればフォームの並び順を使う
  const formOrder = Array.isArray(payload.ordered_human_fields)
    ? payload.ordered_human_fields.map((f) => f.name)
    : Object.keys(data);

  const keys = [...new Set([...formOrder, ...Object.keys(data)])].filter(
    (k) => !CONFIG.hidden.includes(k) && k in data
  );
  const rank = (k) => {
    const i = CONFIG.order.indexOf(k);
    return i === -1 ? CONFIG.order.length + formOrder.indexOf(k) : i;
  };
  keys.sort((a, b) => rank(a) - rank(b));

  return keys.map((k) => ({ label: CONFIG.labels[k] || k, value: data[k] }));
}

// 値を文字列に（チェックボックスの複数選択・添付ファイルにも対応）
function text(v) {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(text).join("、");
  if (typeof v === "object") return v.url ? `${v.filename || "添付ファイル"}: ${v.url}` : JSON.stringify(v);
  return String(v).trim();
}

function valueHtml(v) {
  if (v && typeof v === "object" && !Array.isArray(v) && v.url) {
    return `<a href="${esc(v.url)}" style="color:${CONFIG.accentColor}">${esc(v.filename || "添付ファイルを開く")}</a>`;
  }
  const s = text(v);
  return s ? esc(s).replace(/\r?\n/g, "<br>") : `<span style="color:#999">（未入力）</span>`;
}

// ---------- HTMLメール ----------
function renderHtml({ heading, lead, fields, meta = [] }) {
  const c = CONFIG.accentColor;
  const rows = fields
    .map(
      (f) => `
        <tr>
          <th align="left" valign="top" style="padding:12px 16px;width:32%;background:#f6f7f6;border-bottom:1px solid #e5e7e5;font-size:13px;color:#555;font-weight:bold;">${esc(f.label)}</th>
          <td valign="top" style="padding:12px 16px;border-bottom:1px solid #e5e7e5;font-size:15px;color:#222;line-height:1.7;word-break:break-word;">${valueHtml(f.value)}</td>
        </tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef0ee;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0ee;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;font-family:'Hiragino Sans','Hiragino Kaku Gothic ProN','Yu Gothic',Meiryo,sans-serif;">
        <tr><td style="background:${c};padding:20px 24px;color:#fff;font-size:18px;font-weight:bold;">${esc(heading)}</td></tr>
        <tr><td style="padding:20px 24px 8px;font-size:14px;color:#333;line-height:1.8;">${esc(lead).replace(/\n/g, "<br>")}</td></tr>
        <tr><td style="padding:8px 24px 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-top:2px solid ${c};">${rows}
          </table>
        </td></tr>
        ${meta.length ? `<tr><td style="padding:4px 24px 24px;font-size:12px;color:#888;line-height:1.7;">${meta.map((m) => esc(m).replace(/\n/g, "<br>")).join("<br>")}</td></tr>` : ""}
      </table>
    </td></tr>
  </table>
</body></html>`;
}

// ---------- テキスト版（HTMLが表示できない環境用）----------
function renderText({ heading, fields, footer }) {
  const body = fields.map((f) => `■ ${f.label}\n${text(f.value) || "（未入力）"}`).join("\n\n");
  return `${heading}\n\n----------------------------------------\n${body}\n----------------------------------------\n\n${footer}\n`;
}

// ---------- 送信（Resend API）----------
async function sendMail(env, { to, subject, html, text, reply_to }) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.mailFrom,
      to,
      subject: subject.replace(/[\r\n]+/g, " "),
      html,
      text,
      ...(reply_to ? { reply_to } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Resend APIエラー ${res.status}: ${await res.text()}`);
  return res.json();
}

// ---------- 小物 ----------
function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function fill(tpl, vars) {
  return tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
}
function isEmail(s) {
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s || "");
}
function formatDate(iso) {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", dateStyle: "long", timeStyle: "short" });
}
