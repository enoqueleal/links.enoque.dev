# links.enoque.dev — página de links pessoal (alternativa ao Linktree)

Página de links do **enoque.dev**, sem anúncios nem espera, hospedada na AWS do próprio dono.
Toda a comunicação com o usuário é em **português (pt-BR)**.
Repositório **público**: dados da conta (ID da conta AWS, ARNs, caminhos locais) ficam só no `CLAUDE.local.md` (ignorado pelo git).
Nunca escrever esses dados em arquivos versionados; nas docs, usar placeholders.

## Arquitetura (v3)
```
Visitante ──► CloudFront ──► S3 privado (OAC): index.html, assets/, data/links.json, avatars/
          └─► CloudFront /api/e ──► Lambda "track" (Function URL AWS_IAM + OAC) ──► DynamoDB
Admin (/admin/) ──► Lambda "admin" (Function URL pública + token Bearer) ──► S3 / CloudFront / DynamoDB
```
- Infra em **AWS SAM**: `template.yaml`. Região padrão `sa-east-1`, stack padrão `enoque-dev-links`.
- Convenção de nomes do conjunto de ferramentas: subdomínio `<ferramenta>.enoque.dev`, stack e tag `Application` `enoque-dev-<ferramenta>`.
- Runtime das Lambdas: Node.js 22, ESM (`.mjs`), **sem dependências**: usa o AWS SDK v3 que já vem no runtime.
- Frontend: HTML/CSS/JS puro, sem build e sem framework. Nada de npm no front.

## Estrutura
- `site/index.html`: página pública. Lê `data/links.json`. Com `?preview` recebe dados por `postMessage` (usado pelo admin).
  As tags `og:`/`twitter:` são fixas (robôs não rodam JS) e apontam para `https://links.enoque.dev/`: atualizar junto se nome/bio/foto mudarem.
- `site/admin/index.html`: painel (Editor + Métricas). `admin/api-config.js` é gerado no deploy com a URL da Lambda.
- `site/assets/icons.js`: ícones SVG das marcas, compartilhados entre página e admin.
- `site/assets/avatar.jpg`: foto inicial (vai com o site; também é a `og:image`). Fotos enviadas pelo admin ficam em `avatars/`.
- `site/data/links.json`: dados **iniciais** (enviados só no 1º deploy; depois o admin é a fonte da verdade).
- `lambda/`: API de admin. Rotas `GET /ping`, `POST /save`, `POST /avatar`, `GET /stats?days=N` (0 = todo o período). `validate.mjs` valida e limpa tudo.
- `track/`: coleta de métricas (`GET /api/e?t=v|c&l=<id>&r=<host>&us=<utm_source>`).
- `infra.sh`: `sam build/deploy` + publica o site. Exige `ADMIN_TOKEN` (a Lambda guarda só o SHA-256).
  Parâmetros vão num arquivo YAML temporário, todos sempre enviados (o `sam deploy` mantém o valor anterior de um omitido, e
  `Key=Value` não aceita vazio). Domínio: `APP_DOMAIN` + `APP_CERTIFICATE_ARN` (o template tem `Rules`: um sem o outro falha).
  Tags da stack: `Application=enoque-dev-links`, `ManagedBy=cloudformation`, `Repository=$GITHUB_REPOSITORY` no CI.
- `publish-site.sh`: publica só HTML/JS/assets. Nunca sobrescreve `data/` nem `avatars/`.
- `dev-server.mjs`: servidor local sem AWS e sem dependências.
- `.github/workflows/deploy.yml`: checagens (node --check, `sam validate --lint`, fumaça no dev-server) em PR/push; deploy + fumaça na AWS só na `main`.
- `ci/bootstrap.yaml`: stack `enoque-dev-links-ci` (rodar 1x, local): bucket de artefatos, role do GitHub via OIDC
  (só `repository_id:<ID>:ref:refs/heads/main`: o `sub` do token é customizado no repositório com
  `include_claim_keys = [repository_id, ref]`, para renomear o repo sem quebrar o deploy) e role de execução do
  CloudFormation (limitada a `enoque-dev-links-*`). `infra.sh` usa `SAM_BUCKET`/`CFN_ROLE_ARN` quando definidos.
  A role do GitHub não apaga `data/*` nem escreve em `avatars/*`.

## Rodar localmente
`node dev-server.mjs` → http://localhost:3000 e /admin/ (token `dev-token-local`).
Simula as duas Lambdas. Dados locais ficam em `.local/` (ignorado pelo git). Localmente o país aparece como "??".
Se mudar rotas ou regras nas Lambdas, **espelhe no dev-server.mjs**.

## Decisões já tomadas (não reabrir sem motivo)
- **Repositório dedicado**, fora do monorepo do site principal (GitHub Pages): hospedagem, deploy e credenciais diferentes.
- **Links em JSON no S3, não DynamoDB**: a página muda pouco; cada visita lê um arquivo em cache no CloudFront, sem Lambda nem banco. O versionamento do S3 guarda o histórico (90 dias).
- **Métricas próprias são um experimento** com Lambda a cada evento (1 por visita + 1 por clique) e DynamoDB on-demand. O dono pode desligá-las se o volume ou o custo subir.
- **Flag de métricas** (`metricsEnabled` no links.json, alterada no admin): desligar (a) faz a página parar de enviar e (b) o `/save` põe a Lambda track com **concorrência reservada 0** (sem custo de execução). Ligar remove a concorrência reservada. Vem desligada no 1º deploy.
- Alternativa discutida e não adotada (ainda): CloudFront Function devolvendo 204 + logs do CloudFront no S3 + Lambda agendada 1–3x/dia gravando `stats.json`. Mais barata; seria o caminho se a v3 ficar cara.
- Agrupar eventos no navegador para enviar 1x/dia **não funciona**: cada visitante tem o próprio navegador e a visita dura segundos.
- Google Analytics 4 continua opcional (`gaMeasurementId`), em paralelo às métricas próprias. Usa cookies: se for ligado, avaliar aviso de privacidade (LGPD).
- Domínio próprio: DNS no Cloudflare (CNAME em DNS only) e certificado ACM **curinga** `*.enoque.dev` em us-east-1, pedido fora da stack e compartilhado entre os subdomínios.
- Licença MIT. README curto (vitrine + como rodar); detalhes em `docs/`: `deploy.md` (AWS, domínio, GitHub Actions), `operacao.md` (dia a dia, métricas, GA, problemas) e `arquitetura.md` (arquitetura, segurança, estrutura). Manter o README enxuto.

## Modelo de dados das métricas (DynamoDB, tabela única)
- `pk="s"`, `sk="<YYYY-MM-DD>#total"`: views, uniqueViews, clicks, uniqueClicks
- `pk="s"`, `sk="<dia>#link#<id>"`: clicks, uniqueClicks (+ title, url, kind link|social)
- `pk="s"`, `sk="<dia>#src|country|device|os#<chave>"`: views (e clicks em src)
- `pk="u#<dia>"`, `sk="v#<vid>" | "c#<vid>" | "c#<vid>#<id>"`: marcas de visitante único, TTL `exp` de 3 dias
- Dia no fuso `America/Sao_Paulo`. `vid` = sha256(SALT|dia|IP|UA). **Nunca guardar IP** nem evento cru.
- Cada link/rede tem `id` estável (6–12 [a-z0-9]), gerado pela validação se faltar. Métricas usam o id, não o título.
- A track ignora robôs (regex de user-agent, incluindo HeadlessChrome) e ids que não existem no links.json.

## Segurança (manter)
- Bucket privado; só o CloudFront lê. A Lambda admin só escreve `data/links.json` e `avatars/*`.
- Token comparado em tempo constante; resposta 401 atrasada.
- URLs aceitas: https, http, mailto, tel (bloquear `javascript:`). Avatar: JPG/PNG/WebP de até 2 MB, conferido pelos bytes.
  Caminho do avatar: `avatars/<arquivo>`, `assets/<nome>.(jpg|png|webp)` ou URL https.
- Ícones: só SVGs fixos de `icons.js` entram via innerHTML; textos sempre via textContent.
- CORS da Lambda admin só aceita o domínio do CloudFront (e o domínio próprio, se houver).
- Riscos aceitos: qualquer um pode inflar visualizações chamando `/api/e` (únicos são deduplicados; saída: desligar a flag ou WAF);
  a Function URL da admin é pública (token de 256 bits; custo limitado pela concorrência).

## Lições do deploy de teste (2026-12-01, stack removida depois)
- Validado na AWS: página e admin, track só via CloudFront (Function URL direta = 403), CORS + token da admin, `/save`, `/avatar`,
  `/stats`, flag liga/desliga (concorrência reservada 0 funciona; track desligada devolve 429 ao navegador, ignorado pela página).
- A CloudFront Function redireciona pasta sem barra (`/admin` → `/admin/`, 301). Sem isso os caminhos relativos
  (`api-config.js`, `../assets/`) apontam para a raiz e o admin mostra "ADMIN_API_URL não configurada". O dev-server faz o mesmo.
- Conta nova tem limite de concorrência de Lambda = 10: pedir aumento antes de ligar as métricas com tráfego real.
- Não usar URL de CDN de terceiros como foto: links assinados (TikTok, Instagram) expiram.

## Próximos passos
1. Feito em 2026-12-03: `sub` do OIDC customizado, bootstrap rodado, secret/variables configurados. Falta o 1º run do workflow.
   O repo nasceu com "immutable subject" (GitHub, desde 07/2026): o trust aceita o `sub` com e sem o prefixo
   `repo:dono@id/nome@id`. O workflow mostra o `sub` real no resumo do run; depois do 1º deploy, deixar só o formato usado.
2. Deploy com `APP_DOMAIN=links.enoque.dev` + ARN do certificado curinga; depois CNAME `links` → `<id>.cloudfront.net` no Cloudflare, DNS only.
- Perfil do GitHub ainda não informado nos links.

## Histórico
- v1: página estática com `config.js` + `deploy.sh` (S3 + CloudFront).
- v2: dados em `data/links.json`, admin com prévia ao vivo, Lambda de admin, SAM.
- v3 (atual): métricas próprias + aba Métricas + flag + `dev-server.mjs` + CI/CD com OIDC.
