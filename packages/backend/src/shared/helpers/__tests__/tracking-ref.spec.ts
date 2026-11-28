import { canonicalTrackingRef, checkoutToken, extractTrackingRef, isTrackingToken } from '../tracking-ref';

const SID = '486eb6e2-ca04-47d5-a140-de83858ccda5';
const OLD = `stl_${SID}`;

describe('checkoutToken', () => {
  const token = checkoutToken(SID);

  it('cabe no sck da Hotmart: até 30 caracteres e sem underline', () => {
    expect(token.length).toBeLessThanOrEqual(30);
    expect(token.length).toBeGreaterThanOrEqual(24);
    expect(token).not.toContain('_');
    expect(token).toMatch(/^stl[0-9A-Za-z]{22}$/);
  });

  it('volta para o mesmo uuid, e o formato antigo continua valendo', () => {
    expect(canonicalTrackingRef(token)).toBe(OLD);
    expect(canonicalTrackingRef(OLD)).toBe(OLD);
    expect(canonicalTrackingRef(OLD.toUpperCase())).toBe(OLD);
    expect(isTrackingToken(token)).toBe(true);
    expect(isTrackingToken(OLD)).toBe(true);
    expect(isTrackingToken('meu-codigo')).toBe(false);
  });

  it('o uuid nulo vira 22 zeros depois do stl', () => {
    expect(checkoutToken('00000000-0000-0000-0000-000000000000')).toBe(`stl${'0'.repeat(22)}`);
  });
});

describe('extractTrackingRef', () => {
  it('acha o formato antigo e o novo no meio do webhook', () => {
    const token = checkoutToken(SID);
    expect(extractTrackingRef(`sck=${OLD}&status=paid`)).toBe(OLD);
    expect(extractTrackingRef(JSON.stringify({ sck: token }))).toBe(OLD);
    expect(extractTrackingRef('{"sck":"meu-codigo"}')).toBeNull();
    expect(extractTrackingRef(undefined)).toBeNull();
  });

  it('prefere o formato antigo quando os dois aparecem', () => {
    const other = checkoutToken('ffffffff-0000-4111-8222-333333333333');
    expect(extractTrackingRef(`${other} ${OLD}`)).toBe(OLD);
  });
});
