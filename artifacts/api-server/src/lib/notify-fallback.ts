import { notify, type Notification } from "./notify";

export type FallbackDelivery = { emailSent: boolean; whatsappSent: boolean };

/**
 * DB write fail hone par enquiry ko gum hone se bachata hai.
 *
 * Supabase pause/outage ke waqt bhi visitor ka message owner tak pahunchna
 * chahiye. Pehle admission/feedback/principal routes sirf 503 dete the aur
 * message kahin save nahi hota tha (sirf contact route me fallback tha). Ab
 * chaaron forms ek hi behavior follow karte hain:
 *   1. DB insert try karo.
 *   2. Fail ho toh email (Resend/FormSubmit) + WhatsApp (CallMeBot) best-effort.
 *   3. Koi channel deliver ho jaye toh 202 + `savedToDb: false` (visitor ko
 *      success, owner ko notification).
 *   4. Sab fail ho toh hi 503 + manual WhatsApp link.
 */
export async function notifyWithoutDb(notification: Notification): Promise<FallbackDelivery> {
  try {
    const result = await notify(notification);
    return { emailSent: result.emailSent, whatsappSent: result.whatsappSent };
  } catch (err) {
    console.error("[notify-fallback] notification error:", err);
    return { emailSent: false, whatsappSent: false };
  }
}

/**
 * DB errors ko Render logs me pehchanne layak format me print karta hai.
 * Drizzle errors ko `cause` me wrap karta hai, isliye asli Postgres `code`
 * (ECONNREFUSED, 28P01, 42P01, …) chain me dhoondna padta hai.
 */
export function logDbFailure(scope: string, dbErr: unknown) {
  type ErrLike = { code?: string; detail?: string; message?: string; cause?: unknown };
  let current = dbErr as ErrLike | undefined;
  let pgErr: ErrLike = (dbErr ?? {}) as ErrLike;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (current.code) {
      pgErr = current;
      break;
    }
    current = current.cause as ErrLike | undefined;
  }
  console.error(
    `[${scope}] DB save FAILED — code=${pgErr?.code ?? "unknown"} detail=${pgErr?.detail ?? "-"} message=${pgErr?.message ?? String(dbErr)}`,
    dbErr,
  );
}
