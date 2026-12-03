# links.enoque.dev

Minha página de links, no lugar do Linktree: **sem anúncios, sem tela de espera, rápida e hospedada na minha própria conta AWS**.
No ar em **https://links.enoque.dev**.

- **Página pública** estática, servida pelo CloudFront: carrega em milissegundos e custa centavos por mês.
- **Painel `/admin/`** com prévia ao vivo: edito links, redes, foto, tema e cor, e publico com um clique. Nada de editar JSON nem fazer deploy para trocar um link.
- **Métricas próprias e anônimas** (opcionais): visualizações, visitantes únicos, cliques por link, origem, país, dispositivo e sistema. Sem cookies e sem guardar IP.
- **Google Analytics 4** opcional, em paralelo.
- **Sem dependências**: HTML/CSS/JS puro no front e Node.js 22 nas Lambdas, só com o AWS SDK que já vem no runtime.

Faz parte do conjunto de pequenas ferramentas do [enoque.dev](https://enoque.dev). O código é aberto (MIT): use como base para a sua página.

## Arquitetura

```
Visitante ──► CloudFront ──► S3 privado (OAC): index.html, assets/, data/links.json, avatars/
          └─► CloudFront /api/e ──► Lambda de coleta (Function URL só para o CloudFront) ──► DynamoDB
Você (/admin/) ──► Lambda de admin (Function URL + token) ──► grava o links.json, a foto e invalida o cache
```

**Por que JSON no S3, e não um banco?** Cada visita lê um arquivo estático em cache no CloudFront: não roda Lambda nem banco de dados. A Lambda de admin só roda quando você clica em **Publicar**. Com o versionamento do S3, cada versão do `links.json` fica guardada por 90 dias.

Infraestrutura em [AWS SAM](https://docs.aws.amazon.com/serverless-application-model/) (`template.yaml`), região padrão `sa-east-1`.

## Rodar localmente (sem AWS)

Precisa só do **Node.js 20 ou mais novo**. Não instala nada.

```bash
node dev-server.mjs
```

- Página: http://localhost:3000/
- Admin: http://localhost:3000/admin/ (token: `dev-token-local`)

O `dev-server.mjs` simula as duas Lambdas: o admin salva, envia fotos e mostra métricas de verdade, tudo gravado na pasta `.local/`. Apague essa pasta para voltar aos dados iniciais. Para trocar a porta ou o token: `PORT=8080 ADMIN_TOKEN=outro node dev-server.mjs`. Localmente o país aparece como "??", porque na AWS ele vem do CloudFront.

## Métricas próprias

- A página envia 1 evento ao abrir e 1 a cada clique (`fetch` com `keepalive`, que não atrasa nada).
- A Lambda de coleta soma +1 em contadores diários. **Não guarda IP nem eventos crus.** Visitante único = hash de IP + navegador + data, que muda todo dia; as marcas expiram sozinhas em 3 dias.
- Robôs, prévias de redes sociais e IDs de links que não existem na página são ignorados.
- A Lambda de coleta só pode ser chamada pelo CloudFront (Function URL com `AWS_IAM` + OAC).
- O painel mostra visualizações, visitantes únicos, cliques, cliques únicos, CTR, gráfico diário, cliques por link, origem (referrer ou `utm_source`), país, dispositivo e sistema. Períodos: 7, 30 ou 90 dias, 12 meses ou todo o período (horário de Brasília).

**Ligar e desligar:** no admin, em *Aparência e métricas → Coletar métricas próprias*, marque ou desmarque e clique em **Publicar**. Desligar faz a página parar de enviar eventos e põe a Lambda de coleta com **concorrência reservada 0**: mesmo que alguém continue chamando `/api/e`, ela não executa e não gera custo de execução. A coleta vem **desligada** no primeiro deploy.

Pelo terminal: `aws lambda put-function-concurrency --function-name <TrackFunctionName> --reserved-concurrent-executions 0` (para religar, `delete-function-concurrency`).

**Google Analytics 4:** cole o Measurement ID no admin e publique. Os eventos são `page_view` e `link_click`; para ver por link, registre as dimensões de evento `link_title`, `link_url`, `link_position` e `link_type`. Diferente das métricas próprias, o GA usa cookies: se ligar, avalie um aviso de privacidade (LGPD).

## Publicar na AWS

Pré-requisitos: AWS CLI configurado e [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html).

```bash
export ADMIN_TOKEN="$(openssl rand -base64 32)"   # guarde no seu gerenciador de senhas
./infra.sh
```

No final, o script mostra a URL da página e do admin. O CloudFront leva alguns minutos para ficar no ar na primeira vez.
Os dados iniciais (`site/data/links.json` e a foto `site/assets/avatar.jpg`) só são enviados no primeiro deploy; depois, quem manda é o admin.

Variáveis opcionais: `STACK` (padrão `enoque-dev-links`), `REGION` (padrão `sa-east-1`), `APP_DOMAIN` e `APP_CERTIFICATE_ARN` (domínio próprio, abaixo).

### Domínio próprio (DNS no Cloudflare)

1. **Certificado ACM em us-east-1** (a única região que o CloudFront lê), pedido uma vez, fora da stack. Um curinga serve para todos os subdomínios:
   ```bash
   aws acm request-certificate --region us-east-1 --domain-name '*.seudominio.dev' \
     --subject-alternative-names seudominio.dev --validation-method DNS --query CertificateArn --output text
   aws acm describe-certificate --region us-east-1 --certificate-arn <ARN> \
     --query 'Certificate.DomainValidationOptions[0].ResourceRecord'
   ```
   Crie no Cloudflare o CNAME de validação mostrado, em **DNS only** (nuvem cinza), e **não apague depois**: é com ele que o ACM renova o certificado.
2. **Deploy:** `APP_DOMAIN=links.seudominio.dev APP_CERTIFICATE_ARN=<ARN> ./infra.sh` (ou as variáveis de mesmo nome no GitHub). Os dois vão juntos, senão o deploy falha. No fim, o script mostra o alvo do CNAME.
3. **Cloudflare:** CNAME `links` → `<id>.cloudfront.net`, em **DNS only**. Com o proxy ligado seriam duas CDNs em série.

Para voltar ao domínio `*.cloudfront.net`, faça o deploy sem as duas variáveis. O CORS do admin se ajusta sozinho.

## Deploy pelo GitHub Actions

O workflow `.github/workflows/deploy.yml` roda **checagens** em todo pull request e push (sintaxe JS, `cfn-lint` e um teste de fumaça no `dev-server.mjs`, sem acesso à AWS). Um push na `main` também faz o **deploy** (`./infra.sh`) e um teste de fumaça na URL publicada.

A autenticação na AWS é por **OIDC**: o GitHub não guarda chaves de acesso. Configure uma vez:

**1. Token OIDC pelo ID do repositório.** Por padrão, o GitHub identifica o repositório pelo nome, e renomeá-lo quebraria o deploy. Com esta customização, o token usa o **ID numérico**, que não muda se o repositório for renomeado ou transferido:
```bash
REPO=DONO/REPOSITORIO
gh api -X PUT "repos/$REPO/actions/oidc/customization/sub" --input - <<'EOF'
{ "use_default": false, "include_claim_keys": ["repository_id", "ref"] }
EOF
gh api "repos/$REPO/actions/oidc/customization/sub"   # confere
REPO_ID="$(gh api "repos/$REPO" --jq .id)"; echo "$REPO_ID"
```

**2. Bootstrap (local, uma única vez).** Cria o bucket de artefatos, a role do GitHub (só aceita a branch `main` desse ID de repositório) e a role que o CloudFormation usa para criar a stack:
```bash
# Se a conta já tem o provedor OIDC do GitHub, informe o ARN; senão deixe OidcProviderArn vazio.
OIDC_ARN="$(aws iam list-open-id-connect-providers --query "OpenIDConnectProviderList[?ends_with(Arn,'token.actions.githubusercontent.com')].Arn" --output text)"
aws cloudformation deploy --region sa-east-1 \
  --template-file ci/bootstrap.yaml --stack-name enoque-dev-links-ci \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides GitHubRepositoryId="$REPO_ID" OidcProviderArn="$OIDC_ARN"
aws cloudformation describe-stacks --region sa-east-1 --stack-name enoque-dev-links-ci --query "Stacks[0].Outputs" --output table
```
Renomear o repositório depois não exige nada. Só um repositório **novo** (outro ID) exige repetir os passos 1 e 2.

**3. No GitHub** (*Settings → Secrets and variables → Actions*):

| Tipo | Nome | Valor |
|---|---|---|
| Secret | `ADMIN_TOKEN` | o token do admin |
| Variable | `AWS_ROLE_ARN` | saída `AwsRoleArn` |
| Variable | `CFN_ROLE_ARN` | saída `CfnRoleArn` |
| Variable | `SAM_BUCKET` | saída `SamBucket` |
| Variable | `APP_DOMAIN` | (opcional) ex. `links.seudominio.dev` |
| Variable | `APP_CERTIFICATE_ARN` | (opcional) ARN do certificado em us-east-1 |

**4.** Faça push na `main`. Também dá para rodar manualmente em *Actions → Deploy → Run workflow*.

A role do GitHub **não** pode criar IAM, Lambda ou CloudFront diretamente (isso é do CloudFormation, com uma role limitada aos recursos `enoque-dev-links-*`), nem apagar `data/*` ou mexer em `avatars/*` no bucket. Os links e as fotos continuam sendo do admin.

## No dia a dia
- **Editar links:** abra `/admin/`, entre com o token, edite e clique em **Publicar**. A mudança aparece em até ~1 minuto.
- **Alterar HTML/CSS do site:** push na `main` (ou `./publish-site.sh`, que nunca sobrescreve `data/` nem `avatars/`).
- **Trocar o token:** atualize o secret `ADMIN_TOKEN` e rode o workflow (ou `ADMIN_TOKEN=novo ./infra.sh`).
- **Voltar uma versão dos links:** no console do S3, abra `data/links.json` → *Versões*, baixe a anterior e cole o conteúdo pelo admin.
- **Prévia ao compartilhar:** as tags `og:` do `site/index.html` são fixas (os robôs das redes não rodam JavaScript). Se mudar nome, bio ou foto, atualize-as também.

## Segurança
- O bucket é privado. Só o CloudFront lê (via OAC) e só a Lambda de admin escreve, e apenas em `data/links.json` e `avatars/*`.
- A Lambda guarda só o **hash SHA-256** do token, compara em tempo constante e atrasa as respostas quando o token está errado.
- Tudo que chega ao admin é validado: só URLs `https`, `http`, `mailto` e `tel` (bloqueia `javascript:`), tamanhos limitados e a foto conferida pelos bytes (JPG, PNG ou WebP de até 2 MB).
- O CORS do admin só aceita o domínio do CloudFront e o domínio próprio.
- Textos entram na página sempre como texto; só os ícones SVG fixos de `assets/icons.js` entram como HTML.

## Estrutura
```
site/index.html          página pública (lê data/links.json)
site/admin/index.html    painel de administração (editor + métricas)
site/assets/             ícones SVG compartilhados e a foto inicial
site/data/links.json     dados iniciais (enviados só no 1º deploy)
lambda/                  API de administração (Node.js 22)
track/                   coleta de métricas (Node.js 22)
template.yaml            infraestrutura (AWS SAM)
infra.sh                 cria/atualiza a infraestrutura e publica o site
publish-site.sh          publica só o site (não mexe nos dados)
dev-server.mjs           servidor local (página + admin + métricas, sem AWS)
ci/bootstrap.yaml        roles OIDC + bucket de artefatos para o GitHub Actions (rodar 1x)
.github/workflows/       checagens em PR + deploy na main
```

## Problemas comuns
- **Admin mostra "ADMIN_API_URL não configurada":** abra `/admin/` com a barra final (o CloudFront já redireciona `/admin`; recarregue com Cmd+Shift+R se o navegador guardou a versão antiga).
- **Admin dá "Failed to fetch" ou erro de CORS:** abra o admin pelo domínio do CloudFront ou pelo `APP_DOMAIN`, não pelo arquivo local.
- **Mudança não aparece:** aguarde 1 minuto e recarregue. O admin já invalida o cache.
- **Deploy do GitHub falha ao assumir a role:** confira se o passo 1 (token OIDC pelo ID) foi feito no repositório certo e se o bootstrap recebeu o mesmo ID.

## Licença
[MIT](LICENSE)
