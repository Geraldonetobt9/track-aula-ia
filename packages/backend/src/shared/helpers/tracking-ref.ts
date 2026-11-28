/**
 * Indexador que o snippet escreve no checkout e o webhook devolve.
 *
 * A Hotmart documenta o sck (e o src) com até 30 caracteres e sem underline,
 * porque o _ é reservado pelo sistema (artigo 216441797 da central de ajuda).
 * O formato antigo, stl_<uuid>, tem 40 caracteres e underline: a Hotmart
 * corta ou descarta. O formato novo é stl + 22 caracteres do uuid em base62
 * (25 no total, só letras e números).
 *
 * O id da sessão no banco continua sendo o uuid. Os dois formatos viram o
 * mesmo stl_<uuid> na hora de casar a venda com a visita.
 */

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const OLD = /^stl_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NEW = /^stl[0-9A-Za-z]{22}$/;
const OLD_IN_TEXT = /stl_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const NEW_IN_TEXT = /stl[0-9A-Za-z]{22}/;

/** stl + base62(uuid), 25 caracteres, sem underline. Cabe no sck da Hotmart. */
export function checkoutToken(sessionId: string): string {
  const hex = sessionId.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('session id invalido');
  const digits = [0];
  for (let i = 0; i < hex.length; i++) {
    let carry = parseInt(hex.charAt(i), 16);
    for (let j = 0; j < digits.length; j++) {
      const value = digits[j] * 16 + carry;
      digits[j] = value % 62;
      carry = Math.floor(value / 62);
    }
    while (carry) {
      digits.push(carry % 62);
      carry = Math.floor(carry / 62);
    }
  }
  let out = '';
  for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET.charAt(digits[i]);
  while (out.length < 22) out = `0${out}`;
  return `stl${out}`;
}

export function isTrackingToken(value: string | null | undefined): boolean {
  return !!value && (OLD.test(value) || NEW.test(value));
}

/** stl_<uuid> em minúsculas, ou null se não for um indexador nosso. */
export function canonicalTrackingRef(value: string | null | undefined): string | null {
  if (!value) return null;
  if (OLD.test(value)) return value.toLowerCase();
  if (!NEW.test(value)) return null;
  const body = value.slice(3);
  let n = 0n;
  for (const ch of body) {
    const pos = ALPHABET.indexOf(ch);
    if (pos < 0) return null;
    n = n * 62n + BigInt(pos);
  }
  let hex = n.toString(16);
  while (hex.length < 32) hex = `0${hex}`;
  if (hex.length > 32) return null;
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return `stl_${uuid}`;
}

/** Acha o indexador em qualquer texto (corpo do webhook, célula da planilha). */
export function extractTrackingRef(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const old = raw.match(OLD_IN_TEXT);
  if (old) return canonicalTrackingRef(old[0]);
  const next = raw.match(NEW_IN_TEXT);
  return next ? canonicalTrackingRef(next[0]) : null;
}
