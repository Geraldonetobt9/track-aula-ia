-- Purchase da CAPI por área. true = o webhook manda Purchase, como hoje.
-- false = a venda continua no painel, PageView e InitiateCheckout continuam,
-- e o Purchase não sai (a Casa Sem Xixi já dispara o Purchase no pixel da Hotmart).

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS capi_send_purchase boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.workspaces.capi_send_purchase IS
  'false = não envia o evento Purchase da CAPI nesta área. Os outros eventos seguem.';

-- Casa Sem Xixi (e7e00657-...). Rode depois do merge, junto com esta migration.
-- Pode rodar de novo: só desliga o Purchase dessa área.
UPDATE public.workspaces
SET capi_send_purchase = false
WHERE id::text LIKE 'e7e00657-%';
