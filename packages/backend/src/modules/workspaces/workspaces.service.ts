import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { SupabaseService } from '../../shared/services/supabase.service';
import { isMissingPrefixesColumn } from '../../shared/campaign-prefix';

const WORKSPACE_COLUMNS =
  'id, user_id, name, ad_spend_tax_percentage, campaign_prefixes, created_at, updated_at';
const WORKSPACE_COLUMNS_WITHOUT_PREFIXES =
  'id, user_id, name, ad_spend_tax_percentage, created_at, updated_at';

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly supabase: SupabaseService,
  ) {}

  private async verifyOwnership(userId: string, workspaceId: string): Promise<void> {
    const { data, error } = await this.supabase
      .getClient()
      .from('workspaces')
      .select('id')
      .eq('id', workspaceId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new ForbiddenException('Workspace not found or access denied');
  }

  async list(userId: string, targetUserId?: string) {
    const effectiveUserId = targetUserId ?? userId;

    if (targetUserId && targetUserId !== userId) {
      const isAdmin = await this.supabase.isAdmin(userId);
      if (!isAdmin) {
        throw new ForbiddenException('Admin access required');
      }
    }

    const client = this.supabase.getClient();
    const { data, error } = await client
      .from('workspaces')
      .select(WORKSPACE_COLUMNS)
      .eq('user_id', effectiveUserId)
      .order('created_at', { ascending: true });

    // A migration ainda não rodou: a lista tem que voltar do mesmo jeito de
    // antes, senão a tela acha que não existe área.
    if (error && isMissingPrefixesColumn(error)) {
      const retry = await client
        .from('workspaces')
        .select(WORKSPACE_COLUMNS_WITHOUT_PREFIXES)
        .eq('user_id', effectiveUserId)
        .order('created_at', { ascending: true });
      if (retry.error) throw retry.error;
      return (retry.data ?? []).map((row: Record<string, unknown>) => ({
        ...row,
        campaign_prefixes: null,
      }));
    }

    if (error) throw error;
    return data;
  }

  async updateCampaignPrefixes(
    userId: string,
    workspaceId: string,
    raw: string | null | undefined,
  ) {
    if (!workspaceId) {
      throw new BadRequestException('workspace_id required');
    }
    await this.verifyOwnership(userId, workspaceId);

    const value = raw?.trim() ? raw.trim() : null;
    const { error } = await this.supabase
      .getClient()
      .from('workspaces')
      .update({ campaign_prefixes: value })
      .eq('id', workspaceId)
      .eq('user_id', userId);

    if (error) {
      if (isMissingPrefixesColumn(error)) {
        throw new BadRequestException(
          'Rode a migration de prefixos de campanha no Supabase antes de salvar.',
        );
      }
      throw error;
    }
    return { success: true, campaign_prefixes: value };
  }

  async create(userId: string, name: string) {
    if (!name) {
      throw new BadRequestException('name is required');
    }


    const { data, error } = await this.supabase
      .getClient()
      .from('workspaces')
      .insert({ user_id: userId, name })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new BadRequestException(
          'O banco ainda só permite uma área por usuário. Rode a migration que remove idx_workspaces_one_per_user.',
        );
      }
      throw error;
    }

    return data;
  }

  async update(userId: string, workspaceId: string, name: string) {
    if (!workspaceId || !name) {
      throw new BadRequestException('workspace_id and name required');
    }

    const { error } = await this.supabase
      .getClient()
      .from('workspaces')
      .update({ name })
      .eq('id', workspaceId)
      .eq('user_id', userId);

    if (error) throw error;
    return { success: true };
  }

  async updateAdSpendTax(
    userId: string,
    workspaceId: string,
    percentage: number,
  ) {
    if (!workspaceId) {
      throw new BadRequestException('workspace_id required');
    }
    if (percentage < 0 || percentage > 100) {
      throw new BadRequestException('percentage must be between 0 and 100');
    }

    await this.verifyOwnership(userId, workspaceId);

    const { error } = await this.supabase
      .getClient()
      .from('workspaces')
      .update({ ad_spend_tax_percentage: percentage })
      .eq('id', workspaceId)
      .eq('user_id', userId);

    if (error) throw error;
    return { success: true, ad_spend_tax_percentage: percentage };
  }

  async remove(userId: string, workspaceId: string) {
    if (!workspaceId) {
      throw new BadRequestException('workspace_id required');
    }

    const { error } = await this.supabase
      .getClient()
      .from('workspaces')
      .delete()
      .eq('id', workspaceId)
      .eq('user_id', userId);

    if (error) throw error;
    return { success: true };
  }

}
