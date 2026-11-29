import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../../shared/services/supabase.service';
import { CacheService } from '../../shared/services/cache.service';
import { CollectBatch, CollectEvent, deviceType } from './collect-payload';
import {
  adIdFromUtmContent,
  emptyAttribution,
  hasUtms,
  inheritAttribution,
  pickDonorSession,
  SessionAttribution,
} from './session-attribution';

/** Existência da área muda quase nunca; 5 minutos poupa o banco a cada tracker.js. */
const WORKSPACE_CACHE_TTL_MS = 5 * 60_000;

export interface RequestContext {
  /** IP do visitante. Vai para a sessão porque a CAPI precisa dele (client_ip_address). */
  ip: string | null;
  userAgent: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
}

@Injectable()
export class TrackingIngestService {
  private readonly logger = new Logger(TrackingIngestService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly cache: CacheService,
  ) {}

  /**
   * Grava o lote numa ida só ao banco (RPC tracking_ingest). Devolve quantos
   * eventos entraram.
   *
   * Aguarda a gravação antes de o controller responder, ao contrário do que
   * o desenho "responde e enfileira" sugeriria: na Vercel a função congela
   * assim que a resposta sai, e o trabalho pendente morre junto (ver o fix
   * da sincronização do Meta, c03642e). Nunca lança — o visitante não tem o
   * que fazer com um erro nosso.
   */
  async ingest(batch: CollectBatch, ctx: RequestContext): Promise<number> {
    try {
      await this.inheritRecentAttribution(batch);
      const { data, error } = await this.supabase.getClient().rpc('tracking_ingest', {
        p_workspace_id: batch.workspaceId,
        p_visitor_id: batch.visitorId,
        p_session_id: batch.sessionId,
        p_ctx: {
          user_agent: ctx.userAgent,
          screen_resolution: batch.screenResolution,
          language: batch.language,
          device_type: deviceType(ctx.userAgent),
          country: ctx.country,
          region: ctx.region,
          city: ctx.city,
          fbp: batch.fbp,
          fbc: batch.fbc,
          ip_address: ctx.ip,
        },
        p_events: batch.events,
      });

      if (error) {
        this.logger.warn(`tracking_ingest falhou: ${error.message}`);
        return 0;
      }
      return typeof data === 'number' ? data : 0;
    } catch (err: any) {
      this.logger.warn(`tracking_ingest erro: ${err?.message}`);
      return 0;
    }
  }

  /**
   * Sessão nova sem UTM (o cookie de sessão não voltou segundos depois do
   * pageview) herda a visita do mesmo navegador aberta nos últimos 30 min.
   * Falha aqui não impede a gravação: a sessão entra como chegou.
   */
  private async inheritRecentAttribution(batch: CollectBatch): Promise<void> {
    const carrier = batch.events.find((event) => event.type === 'pageview') ?? batch.events[0];
    if (!carrier) return;
    const client = this.supabase.getClient();

    const { data: self, error: selfError } = await client
      .from('tracking_sessions')
      .select('id, ad_id')
      .eq('workspace_id', batch.workspaceId)
      .eq('session_id', batch.sessionId)
      .maybeSingle();
    if (selfError) {
      this.logger.warn(`herança de UTM: ${selfError.message}`);
      return;
    }
    // Sessão que já existe guarda o que recebeu na abertura. Só completa o
    // ad_id se o utm_content desta leva trouxer nome|id e a linha ainda não tem.
    if (self) {
      if (!self.ad_id && !carrier.ad_id) {
        const adId = adIdFromUtmContent(carrier.utm_content);
        if (adId) carrier.ad_id = adId;
      }
      return;
    }

    const incoming = attributionOf(carrier, batch.fbc);
    let donor: Partial<SessionAttribution> | null = null;
    if (!hasUtms(incoming)) {
      const since = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const { data, error } = await client
        .from('tracking_sessions')
        .select('utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, fbc, ad_id, started_at')
        .eq('workspace_id', batch.workspaceId)
        .eq('visitor_id', batch.visitorId)
        .neq('session_id', batch.sessionId)
        .gte('started_at', since)
        .order('started_at', { ascending: false })
        .limit(10);
      if (error) this.logger.warn(`herança de UTM: ${error.message}`);
      else donor = pickDonorSession(data ?? [], Date.now());
    }

    const next = inheritAttribution(incoming, donor);
    applyAttribution(carrier, next);
    if (!batch.fbc && next.fbc) batch.fbc = next.fbc;
  }

  /** A área existe? Cacheado, porque o tracker.js é pedido em toda visita sem cache do navegador. */
  async workspaceExists(workspaceId: string): Promise<boolean> {
    const key = `tracking:ws:${workspaceId}`;
    const cached = this.cache.get<boolean>(key);
    if (cached !== null) return cached;

    const { data, error } = await this.supabase
      .getClient()
      .from('workspaces')
      .select('id')
      .eq('id', workspaceId)
      .maybeSingle();

    // Erro de banco não vira "não existe" no cache: senão uma instabilidade
    // de segundos desligaria o rastreio da área por 5 minutos.
    if (error) {
      this.logger.warn(`Falha ao conferir area ${workspaceId}: ${error.message}`);
      return true;
    }

    const exists = !!data;
    this.cache.set(key, exists, WORKSPACE_CACHE_TTL_MS);
    return exists;
  }
}

function attributionOf(event: CollectEvent, fbc: string | null): SessionAttribution {
  return {
    ...emptyAttribution(),
    utm_source: event.utm_source,
    utm_medium: event.utm_medium,
    utm_campaign: event.utm_campaign,
    utm_content: event.utm_content,
    utm_term: event.utm_term,
    fbclid: event.fbclid,
    ad_id: event.ad_id,
    fbc,
  };
}

function applyAttribution(event: CollectEvent, next: SessionAttribution): void {
  event.utm_source = next.utm_source;
  event.utm_medium = next.utm_medium;
  event.utm_campaign = next.utm_campaign;
  event.utm_content = next.utm_content;
  event.utm_term = next.utm_term;
  event.fbclid = next.fbclid;
  event.ad_id = next.ad_id;
}
