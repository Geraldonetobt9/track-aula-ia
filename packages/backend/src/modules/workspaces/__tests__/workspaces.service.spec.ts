import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { WorkspacesService } from '../workspaces.service';
import { SupabaseService } from '../../../shared/services/supabase.service';

describe('WorkspacesService', () => {
  const buildChain = (result: any) => {
    const chain: any = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockResolvedValue(result),
      insert: jest.fn().mockReturnThis(),
      update: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue(result),
      maybeSingle: jest.fn().mockResolvedValue(result),
    };
    return chain;
  };

  const compile = async (from: jest.Mock) => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkspacesService,
        {
          provide: SupabaseService,
          useValue: { getClient: () => ({ from }), isAdmin: jest.fn().mockResolvedValue(false) },
        },
      ],
    }).compile();
    return module.get(WorkspacesService);
  };

  describe('create', () => {
    it('throws BadRequestException when name is empty', async () => {
      const service = await compile(jest.fn());
      await expect(service.create('user-1', '')).rejects.toThrow(BadRequestException);
    });

    it('turns a unique violation into a clear 400', async () => {
      const chain = buildChain({ data: null, error: { code: '23505', message: 'duplicate key value' } });
      const service = await compile(jest.fn().mockReturnValue(chain));
      await expect(service.create('user-1', 'Casa Sem Xixi')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('inserts the workspace without touching other rows', async () => {
      const workspace = { id: 'ws-1', user_id: 'user-1', name: 'Casa Sem Xixi' };
      const chain = buildChain({ data: workspace, error: null });
      const service = await compile(jest.fn().mockReturnValue(chain));

      const created = await service.create('user-1', 'Casa Sem Xixi');

      expect(created).toEqual(workspace);
      expect(chain.insert).toHaveBeenCalledWith({ user_id: 'user-1', name: 'Casa Sem Xixi' });
    });
  });

  describe('list', () => {
    it('returns the areas and does not filter a dropped archived_at column', async () => {
      const rows = [{ id: 'dab0157a', name: 'Espaço de Volta', campaign_prefixes: null }];
      const chain = buildChain({ data: rows, error: null });
      const service = await compile(jest.fn().mockReturnValue(chain));

      await expect(service.list('user-1')).resolves.toEqual(rows);
      expect(chain.eq).toHaveBeenCalledWith('user_id', 'user-1');
      expect(chain.is).toBeUndefined();
    });

    it('falls back to the old columns when campaign_prefixes does not exist yet', async () => {
      const missing = {
        data: null,
        error: { code: '42703', message: 'column workspaces.campaign_prefixes does not exist' },
      };
      const rows = [{ id: 'dab0157a', name: 'Espaço de Volta' }];
      const first = buildChain(missing);
      const second = buildChain({ data: rows, error: null });
      const from = jest.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
      const service = await compile(from);

      await expect(service.list('user-1')).resolves.toEqual([
        { id: 'dab0157a', name: 'Espaço de Volta', campaign_prefixes: null },
      ]);
      expect(first.select).toHaveBeenCalledWith(expect.stringContaining('campaign_prefixes'));
      expect(second.select).toHaveBeenCalledWith(expect.not.stringContaining('campaign_prefixes'));
    });
  });

  describe('updateCampaignPrefixes', () => {
    it('saves only the prefix column of the area the owner edited', async () => {
      const owned = buildChain({ data: { id: 'casa' }, error: null });
      const update = buildChain({ error: null });
      const from = jest.fn().mockReturnValueOnce(owned).mockReturnValueOnce(update);
      const service = await compile(from);

      await expect(service.updateCampaignPrefixes('user-1', 'casa', ' csx- ')).resolves.toEqual({
        success: true,
        campaign_prefixes: 'csx-',
      });
      expect(update.update).toHaveBeenCalledWith({ campaign_prefixes: 'csx-' });
      expect(update.eq).toHaveBeenCalledWith('id', 'casa');
      expect(update.eq).toHaveBeenCalledWith('user_id', 'user-1');
    });

    it('stores null when the prefix is cleared', async () => {
      const owned = buildChain({ data: { id: 'casa' }, error: null });
      const update = buildChain({ error: null });
      const from = jest.fn().mockReturnValueOnce(owned).mockReturnValueOnce(update);
      const service = await compile(from);

      await service.updateCampaignPrefixes('user-1', 'casa', '  ');
      expect(update.update).toHaveBeenCalledWith({ campaign_prefixes: null });
    });
  });
});
