import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../../shared/services/supabase.service';
import {
  hasUtms,
  inheritAttribution,
  pickDonorSession,
  SessionAttribution,
  emptyAttribution,
} from './session-attribution';

/**
 * Liga uma venda recém-gravada à visita que levou a ela.
 *
 * A regra de achar a sessão mora no RPC tracking_match_sale. Se essa sessão
 * (a do sck) não tem UTM, a visita anterior do mesmo navegador, começada nos
 * 30 minutos antes do clique no checkout, empresta utm_* e o anúncio.
 *
 * Camada complementar à atribuição por UTM do WebhooksService: não toca em
 * campaign_id, ad_set_id nem ad_internal_id.
 */
@Injectable()
export class VisitorMatchingService {
  private readonly logger = new Logger(VisitorMatchingService.name);

  constructor(private readonly supabase: SupabaseService) {}

  /**
   * Melhor esforço: nunca lança. A venda já está gravada quando isto roda, e
   * uma falha aqui não pode fazer o webhook responder erro — a plataforma
   * reenviaria uma venda que já existe.
   */
  async matchSale(saleId: string): Promise<void> {
    try {
      const { data, error } = await this.supabase
        .getClient()
        .rpc('tracking_match_sale', { p_sale_id: saleId });

      if (error) {
        this.logger.warn(`[matchSale] ${saleId}: ${error.message}`);
        return;
      }
      if (data) {
        this.logger.log(`[matchSale] ${saleId} ligada a sessao ${data.session_id} por ${data.method}`);
      }
      await this.backfillUtmsFromVisitor(saleId);
    } catch (err: any) {
      this.logger.warn(`[matchSale] ${saleId}: ${err?.message}`);
    }
  }

  /**
   * A sessão do sck às vezes é a segunda, sem UTM (o cookie não voltou).
   * Copia a atribuição da sessão com UTM do mesmo visitante, na janela de
   * 30 min antes do clique, para a sessão e para os campos vazios da venda.
   */
  private async backfillUtmsFromVisitor(saleId: string): Promise<void> {
    const client = this.supabase.getClient();
    const { data: sale, error } = await client
      .from('sales')
      .select('id, workspace_id, session_id, sold_at, utm_source, utm_medium, utm_campaign, utm_content, utm_term, ad_id')
      .eq('id', saleId)
      .maybeSingle();
    if (error || !sale?.workspace_id || !sale.session_id) return;

    const { data: session, error: sessionError } = await client
      .from('tracking_sessions')
      .select('id, visitor_id, session_id, checkout_clicked_at, utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, fbc, ad_id')
      .eq('workspace_id', sale.workspace_id)
      .eq('session_id', sale.session_id)
      .maybeSingle();
    if (sessionError || !session || hasUtms(session)) return;

    const anchor = session.checkout_clicked_at || sale.sold_at;
    const anchorMs = anchor ? new Date(anchor).getTime() : Date.now();
    if (!Number.isFinite(anchorMs) || !session.visitor_id) return;
    const since = new Date(anchorMs - 30 * 60 * 1000).toISOString();

    const { data: rows, error: rowsError } = await client
      .from('tracking_sessions')
      .select('utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, fbc, ad_id, started_at')
      .eq('workspace_id', sale.workspace_id)
      .eq('visitor_id', session.visitor_id)
      .neq('session_id', session.session_id)
      .gte('started_at', since)
      .lte('started_at', new Date(anchorMs).toISOString())
      .order('started_at', { ascending: false })
      .limit(10);
    if (rowsError) {
      this.logger.warn(`[matchSale] UTM da visita ${saleId}: ${rowsError.message}`);
      return;
    }

    const donor = pickDonorSession(rows ?? [], anchorMs);
    if (!donor) return;

    const filled = inheritAttribution(attributionFrom(session), donor);
    const { error: sessionUpdateError } = await client
      .from('tracking_sessions')
      .update({
        utm_source: filled.utm_source,
        utm_medium: filled.utm_medium,
        utm_campaign: filled.utm_campaign,
        utm_content: filled.utm_content,
        utm_term: filled.utm_term,
        fbclid: filled.fbclid,
        fbc: filled.fbc,
        ad_id: filled.ad_id,
      })
      .eq('id', session.id);
    if (sessionUpdateError) {
      this.logger.warn(`[matchSale] sessão ${session.session_id}: ${sessionUpdateError.message}`);
    }

    const salePatch: Record<string, string> = {};
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ad_id'] as const) {
      if (!sale[key] && filled[key]) salePatch[key] = filled[key] as string;
    }
    if (Object.keys(salePatch).length === 0) return;
    const { error: saleUpdateError } = await client.from('sales').update(salePatch).eq('id', saleId);
    if (saleUpdateError) {
      this.logger.warn(`[matchSale] venda ${saleId}: ${saleUpdateError.message}`);
      return;
    }
    this.logger.log(`[matchSale] ${saleId} herdou UTM de outra sessão do mesmo visitante`);
  }
}

function attributionFrom(row: Partial<SessionAttribution>): SessionAttribution {
  return {
    ...emptyAttribution(),
    utm_source: row.utm_source ?? null,
    utm_medium: row.utm_medium ?? null,
    utm_campaign: row.utm_campaign ?? null,
    utm_content: row.utm_content ?? null,
    utm_term: row.utm_term ?? null,
    fbclid: row.fbclid ?? null,
    fbc: row.fbc ?? null,
    ad_id: row.ad_id ?? null,
  };
}
