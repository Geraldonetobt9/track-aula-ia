import { describe, expect, it } from 'vitest';
import { metricsWorkspaceParam, resolveActiveWorkspaceId } from '../active-workspace';

const areas = [{ id: 'dab0157a' }, { id: 'casa' }];

describe('resolveActiveWorkspaceId', () => {
  it('não zera a área enquanto a lista ainda está carregando', () => {
    expect(resolveActiveWorkspaceId(false, [], 'dab0157a', 'dab0157a')).toBe('dab0157a');
    expect(resolveActiveWorkspaceId(false, [], null, 'dab0157a')).toBeNull();
  });

  it('só mostra "nenhuma área" depois que a busca confirmou a lista vazia', () => {
    expect(resolveActiveWorkspaceId(true, [], 'dab0157a', 'dab0157a')).toBeNull();
  });

  it('recupera a área salva quando a lista chega', () => {
    expect(resolveActiveWorkspaceId(true, areas, null, 'casa')).toBe('casa');
  });

  it('mantém a área atual se ela ainda existe', () => {
    expect(resolveActiveWorkspaceId(true, areas, 'dab0157a', 'casa')).toBe('dab0157a');
  });

  it('cai na primeira área quando a salva não existe mais', () => {
    expect(resolveActiveWorkspaceId(true, areas, 'sumiu', 'sumiu')).toBe('dab0157a');
  });
});

describe('metricsWorkspaceParam', () => {
  it('Todas as áreas não manda workspace e continua buscando', () => {
    expect(metricsWorkspaceParam('dab0157a', true)).toEqual({ enabled: true });
  });

  it('uma área manda o id dela', () => {
    expect(metricsWorkspaceParam('dab0157a', false)).toEqual({
      enabled: true,
      workspaceId: 'dab0157a',
    });
  });

  it('sem área e sem Todas, não busca', () => {
    expect(metricsWorkspaceParam(null, false)).toEqual({ enabled: false });
  });
});
