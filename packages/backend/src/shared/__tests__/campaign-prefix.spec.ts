import {
  campaignInScope,
  workspaceIdForCampaign,
  dedupeConnections,
  outrosCampaigns,
  parseCampaignPrefixes,
  sliceCampaigns,
  spendScopeForWorkspace,
  type PrefixWorkspace,
} from '../campaign-prefix';

const rows = [
  { name: 'edv-video-1', spend: 10 },
  { name: 'EDV-remarketing', spend: 5 },
  { name: 'csx-plano-7-dias', spend: 7 },
  { name: 'outro-teste', spend: 3 },
  { name: 'edvx-sem-traco', spend: 1 },
];

const edv: PrefixWorkspace = { id: 'edv', prefixes: ['edv-'] };
const csx: PrefixWorkspace = { id: 'csx', prefixes: ['csx-'] };
const principal: PrefixWorkspace = { id: 'principal', prefixes: [] };

const sum = (list: { spend: number }[]) => list.reduce((total, row) => total + row.spend, 0);

describe('parseCampaignPrefixes', () => {
  it('trata vazio como sem filtro', () => {
    expect(parseCampaignPrefixes(null)).toEqual([]);
    expect(parseCampaignPrefixes(undefined)).toEqual([]);
    expect(parseCampaignPrefixes('   ')).toEqual([]);
  });

  it('aceita vírgula e ignora repetido', () => {
    expect(parseCampaignPrefixes(' edv- , CSX- ; edv- ')).toEqual(['edv-', 'csx-']);
  });
});

describe('spendScopeForWorkspace', () => {
  it('sem prefixo em lugar nenhum, a área fica como hoje', () => {
    expect(spendScopeForWorkspace([principal], principal.id)).toEqual({ kind: 'legacy' });
  });

  it('sem área escolhida, mostra a conta inteira', () => {
    expect(spendScopeForWorkspace([edv, csx], null).kind).toBe('all');
    expect(spendScopeForWorkspace([edv, csx], 'all').kind).toBe('all');
  });

  it('área com prefixo só casa o próprio prefixo', () => {
    expect(spendScopeForWorkspace([edv, csx, principal], edv.id)).toEqual({
      kind: 'match',
      prefixes: ['edv-'],
    });
  });

  it('área sem prefixo fica com o que ninguém reivindicou', () => {
    expect(spendScopeForWorkspace([edv, csx, principal], principal.id)).toEqual({
      kind: 'unclaimed',
      claimedByOthers: ['edv-', 'csx-'],
    });
  });
});

describe('fatias somam o total', () => {
  it('com duas áreas prefixadas, a soma mais Outros fecha Todas', () => {
    const workspaces = [edv, csx];
    const all = sliceCampaigns(rows, spendScopeForWorkspace(workspaces, null));
    const edvRows = sliceCampaigns(rows, spendScopeForWorkspace(workspaces, edv.id));
    const csxRows = sliceCampaigns(rows, spendScopeForWorkspace(workspaces, csx.id));
    const outros = outrosCampaigns(rows, workspaces);

    expect(edvRows.map((row) => row.name)).toEqual(['edv-video-1', 'EDV-remarketing']);
    expect(csxRows.map((row) => row.name)).toEqual(['csx-plano-7-dias']);
    expect(outros.map((row) => row.name)).toEqual(['outro-teste', 'edvx-sem-traco']);
    expect(sum(edvRows) + sum(csxRows) + sum(outros)).toBe(sum(all));
    expect(sum(all)).toBe(sum(rows));

    const names = [...edvRows, ...csxRows, ...outros].map((row) => row.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('a área antiga sem prefixo recebe o restante e a soma fecha Todas', () => {
    const workspaces = [principal, csx];
    const all = sliceCampaigns(rows, spendScopeForWorkspace(workspaces, 'all'));
    const principalRows = sliceCampaigns(rows, spendScopeForWorkspace(workspaces, principal.id));
    const csxRows = sliceCampaigns(rows, spendScopeForWorkspace(workspaces, csx.id));

    expect(sum(principalRows) + sum(csxRows)).toBe(sum(all));
    expect(principalRows.find((row) => row.name === 'csx-plano-7-dias')).toBeUndefined();
    expect(csxRows).toHaveLength(1);
  });

  it('no modo legado nenhuma campanha sai da conta', () => {
    const scope = spendScopeForWorkspace([principal], principal.id);
    expect(sliceCampaigns(rows, scope)).toEqual(rows);
    expect(rows.every((row) => campaignInScope(row.name, scope))).toBe(true);
  });

  it('prefixo com traço não pega nome parecido sem o traço', () => {
    const scope = spendScopeForWorkspace([edv], edv.id);
    expect(campaignInScope('edvx-sem-traco', scope)).toBe(false);
    expect(campaignInScope('edv-video-1', scope)).toBe(true);
  });
});

describe('workspaceIdForCampaign', () => {
  const edv = { id: 'dab0157a', prefixes: ['edv-'] };
  const csx = { id: 'e7e00657', prefixes: ['csx-'] };

  it('edv- vai para a área EDV e csx- para a CSX', () => {
    expect(workspaceIdForCampaign('edv-video-1', [edv, csx], 'conexao')).toBe('dab0157a');
    expect(workspaceIdForCampaign('CSX-plano', [edv, csx], 'conexao')).toBe('e7e00657');
    expect(workspaceIdForCampaign('organico', [edv, csx], 'conexao')).toBe('conexao');
  });
});

describe('dedupeConnections', () => {
  it('uma conta só não muda o total', () => {
    const connections = [{ ad_account_id: 'act_1', spend: 40 }];
    expect(dedupeConnections(connections)).toEqual(connections);
  });

  it('a mesma conta ligada duas vezes entra uma vez', () => {
    const connections = [
      { ad_account_id: 'act_1', spend: 40 },
      { ad_account_id: 'act_1', spend: 40 },
      { ad_account_id: 'act_2', spend: 8 },
    ];
    const kept = dedupeConnections(connections);
    expect(kept.map((row) => row.ad_account_id)).toEqual(['act_1', 'act_2']);
    expect(kept.reduce((total, row) => total + row.spend, 0)).toBe(48);
  });
});
