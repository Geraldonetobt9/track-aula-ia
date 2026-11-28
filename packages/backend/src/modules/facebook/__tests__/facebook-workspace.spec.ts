import { chooseFacebookWorkspace } from '../facebook-workspace';

const edv = 'dab0157a-08bb-4667-a7e8-55484987763e';
const csx = 'e7e00657-0000-4000-8000-000000000001';

describe('chooseFacebookWorkspace', () => {
  it('usa a área pedida quando ela é do usuário', () => {
    expect(chooseFacebookWorkspace({
      requestedId: csx,
      requestedOwned: true,
      workspaceIds: [edv, csx],
    })).toEqual({ workspaceId: csx });
  });

  it('recusa uma área que não é dele', () => {
    expect(chooseFacebookWorkspace({
      requestedId: 'outra',
      requestedOwned: false,
      workspaceIds: [edv],
    })).toEqual({ error: 'Área não encontrada para conectar o Facebook.' });
  });

  it('sem pedido, reaproveita a área da conta que já existe', () => {
    expect(chooseFacebookWorkspace({
      requestedOwned: false,
      connectionWorkspaceId: edv,
      workspaceIds: [edv, csx],
    })).toEqual({ workspaceId: edv });
  });

  it('sem pedido e sem conta, só funciona se houver uma área', () => {
    expect(chooseFacebookWorkspace({
      requestedOwned: false,
      workspaceIds: [edv],
    })).toEqual({ workspaceId: edv });
    const missing = chooseFacebookWorkspace({
      requestedOwned: false,
      workspaceIds: [edv, csx],
    });
    expect('error' in missing && missing.error).toMatch(/Escolha a área/);
  });
});
