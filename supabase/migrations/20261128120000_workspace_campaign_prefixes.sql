-- Prefixo do nome das campanhas de cada área (ex.: edv- ou csx-).
--
-- A conta de anúncio é compartilhada. Esta coluna diz qual pedaço do gasto
-- pertence a cada área. Ela nasce vazia e não mexe em nenhuma área que já
-- existe: enquanto estiver vazia, o painel continua somando o gasto inteiro.
--
-- Rode este arquivo no SQL Editor do Supabase. Se ele ainda não tiver sido
-- executado, o painel ignora o filtro e mostra tudo (Todas as áreas).

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS campaign_prefixes text;

COMMENT ON COLUMN public.workspaces.campaign_prefixes IS
  'Prefixos do nome das campanhas desta área, separados por vírgula (ex.: edv-). NULL = sem filtro, o gasto da conta inteira.';
