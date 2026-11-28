-- Integrações de checkout com o mesmo token (um hottok da Hotmart para a conta
-- inteira) escolhem a área pelo id do produto. Lista vazia = coringa: recebe
-- a venda que nenhuma outra lista reclama. Não mexe nas linhas que já existem.

ALTER TABLE public.checkout_integrations
  ADD COLUMN IF NOT EXISTS product_ids text[];

COMMENT ON COLUMN public.checkout_integrations.product_ids IS
  'Ids de produto desta integração (Hotmart product.id ou ucode). NULL = recebe o que nenhuma outra lista reclamar.';
