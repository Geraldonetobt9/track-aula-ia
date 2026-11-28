import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useWorkspaceContext } from '@/contexts/WorkspaceContext';
import { useWorkspaces } from '@/hooks/useWorkspaces';

export function CampaignPrefixesCard() {
  const { activeWorkspace } = useWorkspaceContext();
  const { updateCampaignPrefixes } = useWorkspaces();
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValue(activeWorkspace?.campaign_prefixes ?? '');
  }, [activeWorkspace?.id, activeWorkspace?.campaign_prefixes]);

  if (!activeWorkspace) return null;

  const save = async () => {
    setSaving(true);
    await updateCampaignPrefixes(activeWorkspace.id, value);
    setSaving(false);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Campanhas desta área</CardTitle>
        <CardDescription>
          A conta de anúncio é a mesma para as duas áreas. O prefixo do nome da campanha
          separa o gasto: <span className="text-foreground">edv-</span> para Espaço de Volta
          e <span className="text-foreground">csx-</span> para Casa Sem Xixi. Vazio mantém o
          gasto inteiro da conta, como hoje. Campanha que não começa com nenhum prefixo
          continua em Todas as áreas.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1 space-y-1.5">
          <p className="text-xs text-muted-foreground">Área: {activeWorkspace.name}</p>
          <Input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="csx-"
            className="max-w-xs"
          />
        </div>
        <Button onClick={save} disabled={saving}>
          {saving ? 'Salvando…' : 'Salvar prefixo'}
        </Button>
      </CardContent>
    </Card>
  );
}
