-- A base criou um índice único em workspaces.user_id ("uma área por usuário").
-- Com duas áreas na mesma conta, "Nova área" estoura esse índice e vira 500.
-- Já foi removido na produção; este arquivo deixa o banco novo igual e pode
-- rodar de novo sem efeito.

DROP INDEX IF EXISTS public.idx_workspaces_one_per_user;
