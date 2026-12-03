# Uso no dia a dia

[← Voltar ao README](../README.md)

## Editar a página

- **Links, redes, foto, tema e cor:** abra `/admin/`, entre com o token, edite e clique em **Publicar**. A mudança aparece em até ~1 minuto.
- **HTML/CSS do site:** push na `main` (ou `./publish-site.sh`, que nunca sobrescreve `data/` nem `avatars/`).
- **Voltar uma versão dos links:** no console do S3, abra `data/links.json` → *Versões*, baixe a anterior e cole o conteúdo pelo admin.
- **Prévia ao compartilhar (WhatsApp, LinkedIn…):** as tags `og:` do `site/index.html` são fixas, porque os robôs das
  redes não rodam JavaScript. Se mudar nome, bio ou foto, atualize-as também.

## Métricas próprias

O painel mostra visualizações, visitantes únicos, cliques, cliques únicos, CTR, gráfico diário, cliques por link,
origem (site de origem ou `utm_source`), país, dispositivo e sistema. Períodos: 7, 30 ou 90 dias, 12 meses ou todo o
período, no horário de Brasília.

**Ligar e desligar:** no admin, em *Aparência e métricas → Coletar métricas próprias*, marque ou desmarque e clique em
**Publicar**. A coleta vem **desligada** no primeiro deploy.

Pelo terminal: `aws lambda put-function-concurrency --function-name <TrackFunctionName> --reserved-concurrent-executions 0`
(para religar, `delete-function-concurrency`).

> Contas AWS novas costumam ter limite de 10 execuções simultâneas de Lambda. Antes de ligar a coleta com tráfego real,
> peça o aumento em *Service Quotas → AWS Lambda → Concurrent executions*.

**Para dar nome à origem do tráfego**, use `utm_source` no link que você divulga, por exemplo
`https://links.seudominio.dev/?utm_source=instagram`.

## Google Analytics 4

Cole o Measurement ID (`G-…`) no admin e publique. Os eventos são `page_view` e `link_click`; para ver por link,
registre no GA as dimensões de evento `link_title`, `link_url`, `link_position` e `link_type`.
Diferente das métricas próprias, o GA usa cookies: avalie um aviso de privacidade (LGPD).

## Trocar o token do admin

Gere um novo (`openssl rand -base64 32`), atualize o secret `ADMIN_TOKEN` no GitHub e rode o workflow
(*Actions → Deploy → Run workflow*). Sem GitHub Actions: `ADMIN_TOKEN=novo ./infra.sh`.

## Rodar localmente

`node dev-server.mjs` simula as duas Lambdas: o admin salva, envia fotos e mostra métricas de verdade, tudo gravado na
pasta `.local/`. Apague essa pasta para voltar aos dados iniciais. Para trocar a porta ou o token:
`PORT=8080 ADMIN_TOKEN=outro node dev-server.mjs`. Localmente o país aparece como "??", porque na AWS ele vem do CloudFront.

## Problemas comuns

- **Admin mostra "ADMIN_API_URL não configurada":** abra `/admin/` com a barra final (o CloudFront já redireciona
  `/admin`; recarregue com Cmd+Shift+R se o navegador guardou a versão antiga).
- **Admin dá "Failed to fetch" ou erro de CORS:** abra o admin pelo domínio publicado, não pelo arquivo local.
- **Mudança não aparece:** aguarde 1 minuto e recarregue. O admin já invalida o cache.
- **GA não registra a visita:** desligue o bloqueador de anúncios e confira em *Relatórios → Tempo real*.
- **Falhas de deploy:** veja [Publicar → Problemas no deploy](deploy.md#problemas-no-deploy).
