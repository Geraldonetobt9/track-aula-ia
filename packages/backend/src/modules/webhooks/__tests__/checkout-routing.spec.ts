import { pickIntegrationByProduct, productKeys } from '../checkout-routing';

const edv = { id: 'edv', user_id: 'u', workspace_id: 'w-edv', product_ids: null, created_at: '2026-01-01T00:00:00Z' };
const csx = {
  id: 'csx',
  user_id: 'u',
  workspace_id: 'w-csx',
  product_ids: ['111', '222', '333', '444'],
  created_at: '2026-06-01T00:00:00Z',
};

describe('pickIntegrationByProduct', () => {
  it('uma integração só segue recebendo qualquer produto', () => {
    expect(pickIntegrationByProduct([edv], productKeys('999', 'ucode-x'))).toEqual({
      match: edv,
      ambiguous: false,
    });
    expect(pickIntegrationByProduct([csx], productKeys('999'))).toEqual({
      match: csx,
      ambiguous: false,
    });
  });

  it('duas integrações: o id do produto escolhe a lista, e o ucode também', () => {
    expect(pickIntegrationByProduct([csx, edv], productKeys('222')).match?.id).toBe('csx');
    expect(pickIntegrationByProduct([edv, csx], productKeys(222)).match?.id).toBe('csx');
    const withUcode = { ...csx, product_ids: ['UC-1'] };
    expect(pickIntegrationByProduct([edv, withUcode], productKeys('8727564', 'UC-1')).match?.id).toBe('csx');
  });

  it('produto fora das listas cai na integração sem ids (a área que já existia)', () => {
    const decision = pickIntegrationByProduct([csx, edv], productKeys('8727564'));
    expect(decision).toEqual({ match: edv, ambiguous: false });
  });

  it('várias sem lista: fica a mais antiga e avisa', () => {
    const newer = { id: 'nova', user_id: 'u', workspace_id: 'w-nova', product_ids: null, created_at: '2026-08-01T00:00:00Z' };
    const decision = pickIntegrationByProduct([newer, edv], productKeys('1'));
    expect(decision.match?.id).toBe('edv');
    expect(decision.ambiguous).toBe(true);
  });

  it('nenhuma lista vazia e produto sem dono: a mais antiga, com aviso', () => {
    const other = { id: 'outra', user_id: 'u', workspace_id: 'w-outra', product_ids: ['9'], created_at: '2026-02-01T00:00:00Z' };
    const decision = pickIntegrationByProduct([csx, other], productKeys('1'));
    expect(decision.match?.id).toBe('outra');
    expect(decision.ambiguous).toBe(true);
  });
});
