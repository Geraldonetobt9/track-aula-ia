-- Sessão nova sem UTM herda a visita do mesmo navegador dos últimos 30 min
-- (o cookie de sessão às vezes não volta, e o ViewContent abre outra sessão).
-- ad_id sai de utm_content "nome|id". A venda casada por sck numa sessão sem
-- UTM pega a mesma herança. O hottok sai de sales.metadata.

CREATE OR REPLACE FUNCTION public.tracking_ingest(
  p_workspace_id uuid,
  p_visitor_id text,
  p_session_id text,
  p_ctx jsonb,
  p_events jsonb
)
RETURNS int
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_first jsonb;
  v_pageviews int;
  v_clicked boolean;
  v_exit boolean;
  v_exit_duration int;
  v_new_session boolean;
  v_count int;
  v_prev tracking_sessions%ROWTYPE;
  v_ad text;
BEGIN
  IF p_events IS NULL OR jsonb_array_length(p_events) = 0 THEN
    RETURN 0;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM workspaces WHERE id = p_workspace_id) THEN
    RETURN 0;
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE e->>'type' = 'pageview'),
    COALESCE(bool_or(e->>'type' = 'checkout_click'), false),
    COALESCE(bool_or(e->>'type' = 'page_exit'), false),
    MAX((e->>'duration_seconds')::int) FILTER (WHERE e->>'type' = 'page_exit')
  INTO v_pageviews, v_clicked, v_exit, v_exit_duration
  FROM jsonb_array_elements(p_events) e;

  SELECT e INTO v_first
  FROM jsonb_array_elements(p_events) WITH ORDINALITY AS t(e, i)
  ORDER BY (e->>'type' = 'pageview') DESC, i
  LIMIT 1;

  IF COALESCE(v_first->>'utm_source', '') = ''
     AND COALESCE(v_first->>'utm_medium', '') = ''
     AND COALESCE(v_first->>'utm_campaign', '') = ''
     AND COALESCE(v_first->>'utm_content', '') = ''
     AND COALESCE(v_first->>'utm_term', '') = ''
  THEN
    SELECT * INTO v_prev
    FROM tracking_sessions
    WHERE workspace_id = p_workspace_id
      AND visitor_id = p_visitor_id
      AND session_id IS DISTINCT FROM p_session_id
      AND started_at >= v_now - interval '30 minutes'
      AND (
        utm_source IS NOT NULL OR utm_medium IS NOT NULL OR utm_campaign IS NOT NULL
        OR utm_content IS NOT NULL OR utm_term IS NOT NULL
      )
    ORDER BY started_at DESC
    LIMIT 1;

    IF FOUND THEN
      IF v_prev.utm_source IS NOT NULL THEN
        v_first := jsonb_set(v_first, '{utm_source}', to_jsonb(v_prev.utm_source));
      END IF;
      IF v_prev.utm_medium IS NOT NULL THEN
        v_first := jsonb_set(v_first, '{utm_medium}', to_jsonb(v_prev.utm_medium));
      END IF;
      IF v_prev.utm_campaign IS NOT NULL THEN
        v_first := jsonb_set(v_first, '{utm_campaign}', to_jsonb(v_prev.utm_campaign));
      END IF;
      IF v_prev.utm_content IS NOT NULL THEN
        v_first := jsonb_set(v_first, '{utm_content}', to_jsonb(v_prev.utm_content));
      END IF;
      IF v_prev.utm_term IS NOT NULL THEN
        v_first := jsonb_set(v_first, '{utm_term}', to_jsonb(v_prev.utm_term));
      END IF;
      IF COALESCE(v_first->>'fbclid', '') = '' AND v_prev.fbclid IS NOT NULL THEN
        v_first := jsonb_set(v_first, '{fbclid}', to_jsonb(v_prev.fbclid));
      END IF;
      IF COALESCE(v_first->>'ad_id', '') = '' AND v_prev.ad_id IS NOT NULL THEN
        v_first := jsonb_set(v_first, '{ad_id}', to_jsonb(v_prev.ad_id));
      END IF;
      IF COALESCE(p_ctx->>'fbc', '') = '' AND v_prev.fbc IS NOT NULL THEN
        p_ctx := jsonb_set(COALESCE(p_ctx, '{}'::jsonb), '{fbc}', to_jsonb(v_prev.fbc));
      END IF;
    END IF;
  END IF;

  IF COALESCE(v_first->>'ad_id', '') = '' THEN
    v_ad := NULLIF(btrim(regexp_replace(COALESCE(v_first->>'utm_content', ''), '^.*\|', '')), '');
    IF v_ad ~ '^[0-9]{6,}$' THEN
      v_first := jsonb_set(v_first, '{ad_id}', to_jsonb(v_ad));
    END IF;
  END IF;

  INSERT INTO tracking_sessions AS s (
    workspace_id, visitor_id, session_id, started_at, ended_at, duration_seconds,
    utm_source, utm_medium, utm_campaign, utm_content, utm_term,
    fbclid, gclid, ad_id, landing_page, referrer,
    user_agent, screen_resolution, language, device_type, country, region, city,
    fbp, fbc, ip_address,
    pageviews, had_checkout_click, checkout_clicked_at
  ) VALUES (
    p_workspace_id, p_visitor_id, p_session_id, v_now, v_now,
    CASE WHEN v_exit THEN v_exit_duration END,
    NULLIF(v_first->>'utm_source', ''), NULLIF(v_first->>'utm_medium', ''), NULLIF(v_first->>'utm_campaign', ''),
    NULLIF(v_first->>'utm_content', ''), NULLIF(v_first->>'utm_term', ''),
    NULLIF(v_first->>'fbclid', ''), NULLIF(v_first->>'gclid', ''), NULLIF(v_first->>'ad_id', ''),
    COALESCE(v_first->>'url', ''), v_first->>'referrer',
    p_ctx->>'user_agent', p_ctx->>'screen_resolution', p_ctx->>'language',
    p_ctx->>'device_type', p_ctx->>'country', p_ctx->>'region', p_ctx->>'city',
    p_ctx->>'fbp', NULLIF(p_ctx->>'fbc', ''), NULLIF(p_ctx->>'ip_address', ''),
    v_pageviews, v_clicked, CASE WHEN v_clicked THEN v_now END
  )
  ON CONFLICT (workspace_id, session_id) DO UPDATE SET
    ended_at = v_now,
    pageviews = s.pageviews + EXCLUDED.pageviews,
    had_checkout_click = s.had_checkout_click OR EXCLUDED.had_checkout_click,
    checkout_clicked_at = COALESCE(s.checkout_clicked_at, EXCLUDED.checkout_clicked_at),
    duration_seconds = CASE
      WHEN v_exit THEN GREATEST(
        COALESCE(s.duration_seconds, 0),
        COALESCE(EXCLUDED.duration_seconds, 0),
        EXTRACT(EPOCH FROM (v_now - s.started_at))::int
      )
      ELSE s.duration_seconds
    END,
    utm_source   = COALESCE(s.utm_source,   EXCLUDED.utm_source),
    utm_medium   = COALESCE(s.utm_medium,   EXCLUDED.utm_medium),
    utm_campaign = COALESCE(s.utm_campaign, EXCLUDED.utm_campaign),
    utm_content  = COALESCE(s.utm_content,  EXCLUDED.utm_content),
    utm_term     = COALESCE(s.utm_term,     EXCLUDED.utm_term),
    fbclid       = COALESCE(s.fbclid,       EXCLUDED.fbclid),
    gclid        = COALESCE(s.gclid,        EXCLUDED.gclid),
    ad_id        = COALESCE(s.ad_id,        EXCLUDED.ad_id),
    fbp          = COALESCE(s.fbp,          EXCLUDED.fbp),
    fbc          = COALESCE(EXCLUDED.fbc,   s.fbc),
    ip_address   = COALESCE(EXCLUDED.ip_address, s.ip_address),
    user_agent   = COALESCE(EXCLUDED.user_agent, s.user_agent),
    landing_page = CASE WHEN s.landing_page = '' THEN EXCLUDED.landing_page ELSE s.landing_page END
  RETURNING (xmax = 0) INTO v_new_session;

  INSERT INTO tracking_visitors AS v (
    workspace_id, visitor_id, first_seen_at, last_seen_at, total_sessions, total_pageviews,
    first_utm_source, first_utm_medium, first_utm_campaign, first_utm_content, first_referrer,
    country, region, city, device_type
  ) VALUES (
    p_workspace_id, p_visitor_id, v_now, v_now, 1, v_pageviews,
    NULLIF(v_first->>'utm_source', ''), NULLIF(v_first->>'utm_medium', ''), NULLIF(v_first->>'utm_campaign', ''),
    NULLIF(v_first->>'utm_content', ''), v_first->>'referrer',
    p_ctx->>'country', p_ctx->>'region', p_ctx->>'city', p_ctx->>'device_type'
  )
  ON CONFLICT (workspace_id, visitor_id) DO UPDATE SET
    last_seen_at = v_now,
    total_pageviews = v.total_pageviews + EXCLUDED.total_pageviews,
    total_sessions = v.total_sessions + CASE WHEN v_new_session THEN 1 ELSE 0 END,
    country = COALESCE(EXCLUDED.country, v.country),
    region = COALESCE(EXCLUDED.region, v.region),
    city = COALESCE(EXCLUDED.city, v.city),
    device_type = COALESCE(EXCLUDED.device_type, v.device_type);

  INSERT INTO tracking_events (workspace_id, session_id, visitor_id, event_type, event_name, url, metadata, occurred_at)
  SELECT
    p_workspace_id, p_session_id, p_visitor_id,
    e->>'type', e->>'name', e->>'url',
    NULLIF(jsonb_strip_nulls(jsonb_build_object(
      'event_id', e->'event_id',
      'duration_seconds', e->'duration_seconds',
      'page_id', e->'page_id',
      'referrer', e->'referrer',
      'props', e->'props'
    )), '{}'::jsonb),
    v_now
  FROM jsonb_array_elements(p_events) e;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.tracking_ingest(uuid, text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tracking_ingest(uuid, text, text, jsonb, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.tracking_match_sale(p_sale_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_sale sales%ROWTYPE;
  v_session tracking_sessions%ROWTYPE;
  v_donor tracking_sessions%ROWTYPE;
  v_anchor timestamptz;
  v_ad text;
  v_method text;
  v_text text;
  v_sid text;
  v_tok text;
  v_fbclid text;
  v_candidates int;
BEGIN
  SELECT * INTO v_sale FROM sales WHERE id = p_sale_id;
  IF NOT FOUND OR v_sale.workspace_id IS NULL OR v_sale.session_id IS NOT NULL THEN
    RETURN NULL;
  END IF;

  IF v_sale.order_external_id IS NOT NULL THEN
    SELECT s.* INTO v_session
    FROM sales o
    JOIN tracking_sessions s
      ON s.workspace_id = o.workspace_id AND s.session_id = o.session_id
    WHERE o.workspace_id = v_sale.workspace_id
      AND o.order_external_id = v_sale.order_external_id
      AND o.id <> v_sale.id
      AND o.session_id IS NOT NULL
    LIMIT 1;
    IF FOUND THEN v_method := 'order'; END IF;
  END IF;

  IF v_method IS NULL THEN
    v_text := concat_ws(' ', v_sale.metadata::text, v_sale.utm_source, v_sale.utm_medium,
                        v_sale.utm_campaign, v_sale.utm_content, v_sale.utm_term, v_sale.ad_id);
    v_sid := substring(v_text FROM 'stl_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})');
    IF v_sid IS NULL THEN
      v_tok := substring(v_text FROM 'stl[0-9A-Za-z]{22}');
      IF v_tok IS NOT NULL THEN
        v_sid := public.tracking_token_session(v_tok);
      END IF;
    END IF;
    IF v_sid IS NOT NULL THEN
      SELECT * INTO v_session FROM tracking_sessions
      WHERE workspace_id = v_sale.workspace_id AND session_id = v_sid;
      IF FOUND THEN v_method := 'sck'; END IF;
    END IF;
  END IF;

  IF v_method IS NULL THEN
    v_fbclid := NULLIF(COALESCE(
      v_sale.metadata->>'fbclid',
      v_sale.metadata->'tracking'->>'fbclid',
      NULLIF(split_part(COALESCE(v_sale.metadata->>'fbc', ''), '.', 4), '')
    ), '');
    IF v_fbclid IS NOT NULL THEN
      SELECT * INTO v_session FROM tracking_sessions
      WHERE workspace_id = v_sale.workspace_id
        AND fbclid = v_fbclid
        AND started_at <= v_sale.sold_at + interval '5 minutes'
        AND started_at >= v_sale.sold_at - interval '7 days'
      ORDER BY started_at DESC
      LIMIT 1;
      IF FOUND THEN v_method := 'fbclid'; END IF;
    END IF;
  END IF;

  IF v_method IS NULL
     AND v_sale.utm_source IS NOT NULL
     AND v_sale.utm_campaign IS NOT NULL
     AND v_sale.utm_content IS NOT NULL THEN
    SELECT COUNT(*) INTO v_candidates
    FROM tracking_sessions
    WHERE workspace_id = v_sale.workspace_id
      AND utm_source = v_sale.utm_source
      AND utm_campaign = v_sale.utm_campaign
      AND utm_content = v_sale.utm_content
      AND had_checkout_click
      AND sale_id IS NULL
      AND checkout_clicked_at BETWEEN v_sale.sold_at - interval '24 hours'
                                  AND v_sale.sold_at + interval '5 minutes';

    IF v_candidates = 1 THEN
      SELECT * INTO v_session
      FROM tracking_sessions
      WHERE workspace_id = v_sale.workspace_id
        AND utm_source = v_sale.utm_source
        AND utm_campaign = v_sale.utm_campaign
        AND utm_content = v_sale.utm_content
        AND had_checkout_click
        AND sale_id IS NULL
        AND checkout_clicked_at BETWEEN v_sale.sold_at - interval '24 hours'
                                    AND v_sale.sold_at + interval '5 minutes';
      v_method := 'utm_exact';
    END IF;
  END IF;

  IF v_method IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_session.utm_source IS NULL
     AND v_session.utm_medium IS NULL
     AND v_session.utm_campaign IS NULL
     AND v_session.utm_content IS NULL
     AND v_session.utm_term IS NULL
     AND v_session.visitor_id IS NOT NULL
  THEN
    v_anchor := COALESCE(v_session.checkout_clicked_at, v_sale.sold_at, now());
    SELECT * INTO v_donor
    FROM tracking_sessions
    WHERE workspace_id = v_sale.workspace_id
      AND visitor_id = v_session.visitor_id
      AND id <> v_session.id
      AND started_at <= v_anchor
      AND started_at >= v_anchor - interval '30 minutes'
      AND (
        utm_source IS NOT NULL OR utm_medium IS NOT NULL OR utm_campaign IS NOT NULL
        OR utm_content IS NOT NULL OR utm_term IS NOT NULL
      )
    ORDER BY started_at DESC
    LIMIT 1;

    IF FOUND THEN
      v_ad := NULLIF(btrim(regexp_replace(COALESCE(v_donor.utm_content, ''), '^.*\|', '')), '');
      IF v_ad IS NULL OR v_ad !~ '^[0-9]{6,}$' THEN
        v_ad := NULL;
      END IF;
      UPDATE tracking_sessions SET
        utm_source = COALESCE(utm_source, v_donor.utm_source),
        utm_medium = COALESCE(utm_medium, v_donor.utm_medium),
        utm_campaign = COALESCE(utm_campaign, v_donor.utm_campaign),
        utm_content = COALESCE(utm_content, v_donor.utm_content),
        utm_term = COALESCE(utm_term, v_donor.utm_term),
        fbclid = COALESCE(fbclid, v_donor.fbclid),
        fbc = COALESCE(fbc, v_donor.fbc),
        ad_id = COALESCE(ad_id, v_donor.ad_id, v_ad)
      WHERE id = v_session.id;
      v_session.utm_source := COALESCE(v_session.utm_source, v_donor.utm_source);
      v_session.utm_medium := COALESCE(v_session.utm_medium, v_donor.utm_medium);
      v_session.utm_campaign := COALESCE(v_session.utm_campaign, v_donor.utm_campaign);
      v_session.utm_content := COALESCE(v_session.utm_content, v_donor.utm_content);
      v_session.utm_term := COALESCE(v_session.utm_term, v_donor.utm_term);
      v_session.ad_id := COALESCE(v_session.ad_id, v_donor.ad_id, v_ad);
    END IF;
  END IF;

  UPDATE sales
  SET session_id = v_session.session_id,
      visitor_id = v_session.visitor_id,
      matched_session_at = now(),
      match_method = v_method,
      utm_source = COALESCE(utm_source, v_session.utm_source),
      utm_medium = COALESCE(utm_medium, v_session.utm_medium),
      utm_campaign = COALESCE(utm_campaign, v_session.utm_campaign),
      utm_content = COALESCE(utm_content, v_session.utm_content),
      utm_term = COALESCE(utm_term, v_session.utm_term),
      ad_id = COALESCE(ad_id, v_session.ad_id)
  WHERE id = p_sale_id;

  UPDATE tracking_sessions
  SET sale_id = p_sale_id, matched_at = now(), match_method = v_method
  WHERE id = v_session.id AND sale_id IS NULL;

  RETURN jsonb_build_object('session_id', v_session.session_id, 'method', v_method);
END;
$$;

REVOKE ALL ON FUNCTION public.tracking_match_sale(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tracking_match_sale(uuid) TO service_role;

-- O token da Hotmart não fica na venda. Pode rodar de novo: a segunda vez
-- não acha mais a chave.
UPDATE public.sales
SET metadata = metadata - 'hottok'
WHERE metadata ? 'hottok';
