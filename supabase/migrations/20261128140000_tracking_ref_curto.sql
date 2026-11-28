-- O indexador novo do checkout é stl + 22 caracteres em base62 (sem underline,
-- 25 no total). O sck da Hotmart aceita no máximo 30 caracteres e não aceita "_",
-- então o formato antigo stl_<uuid> (40 caracteres) não cabe.
--
-- A sessão no banco continua sendo o uuid. Esta função só traduz o token.
-- O formato antigo segue casando do mesmo jeito.

CREATE OR REPLACE FUNCTION public.tracking_token_session(token text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  alphabet constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  body text;
  n numeric := 0;
  i int;
  pos int;
  hex text := '';
  digit int;
BEGIN
  IF token IS NULL THEN
    RETURN NULL;
  END IF;
  IF token ~* '^stl_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN lower(substring(token from 5));
  END IF;
  IF token !~ '^stl[0-9A-Za-z]{22}$' THEN
    RETURN NULL;
  END IF;

  body := substring(token from 4);
  FOR i IN 1..length(body) LOOP
    pos := position(substring(body from i for 1) in alphabet) - 1;
    IF pos < 0 THEN
      RETURN NULL;
    END IF;
    n := n * 62 + pos;
  END LOOP;

  FOR i IN 1..32 LOOP
    digit := mod(n, 16)::int;
    hex := substr('0123456789abcdef', digit + 1, 1) || hex;
    n := trunc(n / 16);
  END LOOP;

  RETURN substring(hex, 1, 8) || '-' || substring(hex, 9, 4) || '-' ||
         substring(hex, 13, 4) || '-' || substring(hex, 17, 4) || '-' ||
         substring(hex, 21, 8);
END;
$$;

-- O casamento da venda procura o token curto além do stl_<uuid>.
CREATE OR REPLACE FUNCTION public.tracking_match_sale(p_sale_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_sale sales%ROWTYPE;
  v_session tracking_sessions%ROWTYPE;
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

  UPDATE sales
  SET session_id = v_session.session_id,
      visitor_id = v_session.visitor_id,
      matched_session_at = now(),
      match_method = v_method
  WHERE id = p_sale_id;

  UPDATE tracking_sessions
  SET sale_id = p_sale_id, matched_at = now(), match_method = v_method
  WHERE id = v_session.id AND sale_id IS NULL;

  RETURN jsonb_build_object('session_id', v_session.session_id, 'method', v_method);
END;
$$;

REVOKE ALL ON FUNCTION public.tracking_token_session(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tracking_token_session(text) TO service_role;

REVOKE ALL ON FUNCTION public.tracking_match_sale(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tracking_match_sale(uuid) TO service_role;

-- Valor do ViewContent por área. Vazio = o evento sai sem value (o 27 fixo saiu).
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS view_content_value numeric;

COMMENT ON COLUMN public.workspaces.view_content_value IS
  'Valor em BRL do evento ViewContent desta área. NULL = sem value.';
