# Publicar

[← Voltar ao README](../README.md)

## Publicar pelo terminal

Pré-requisitos: [AWS CLI](https://aws.amazon.com/cli/) configurado e
[AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html).

```bash
export ADMIN_TOKEN="$(openssl rand -base64 32)"   # guarde no seu gerenciador de senhas
./infra.sh
```

No final, o script mostra a URL da página e do admin. O CloudFront leva alguns minutos para ficar no ar na primeira vez.
Os dados iniciais (`site/data/links.json` e a foto `site/assets/avatar.jpg`) só são enviados no primeiro deploy; depois,
quem manda é o admin.

Variáveis opcionais:

| Variável | Padrão | Para quê |
|---|---|---|
| `STACK` | `enoque-dev-links` | nome da stack |
| `REGION` | `sa-east-1` | região |
| `APP_DOMAIN` | (vazio) | domínio próprio, ex. `links.seudominio.dev` |
| `APP_CERTIFICATE_ARN` | (vazio) | certificado do domínio próprio (vai junto com `APP_DOMAIN`) |

## Domínio próprio (DNS no Cloudflare)

1. **Certificado ACM em us-east-1** (a única região que o CloudFront lê), pedido uma vez, fora da stack. Um curinga
   serve para todos os subdomínios:
   ```bash
   aws acm request-certificate --region us-east-1 --domain-name '*.seudominio.dev' \
     --subject-alternative-names seudominio.dev --validation-method DNS --query CertificateArn --output text
   aws acm describe-certificate --region us-east-1 --certificate-arn <ARN> \
     --query 'Certificate.DomainValidationOptions[0].ResourceRecord'
   ```
   Crie no Cloudflare o CNAME de validação mostrado, em **DNS only** (nuvem cinza), e **não apague depois**: é com ele
   que o ACM renova o certificado.
2. **Deploy:** `APP_DOMAIN=links.seudominio.dev APP_CERTIFICATE_ARN=<ARN> ./infra.sh` (ou as variáveis de mesmo nome no
   GitHub). Os dois vão juntos, senão o deploy falha. No fim, o script mostra o alvo do CNAME.
3. **Cloudflare:** CNAME `links` → `<id>.cloudfront.net`, em **DNS only**. Com o proxy ligado seriam duas CDNs em série.

Para voltar ao domínio `*.cloudfront.net`, faça o deploy sem as duas variáveis. O CORS do admin se ajusta sozinho.

## Deploy pelo GitHub Actions

O workflow `.github/workflows/deploy.yml` roda **checagens** em todo pull request e push (sintaxe JS, `cfn-lint` e um
teste no `dev-server.mjs`, sem acesso à AWS). Um push na `main` também faz o **deploy** (`./infra.sh`) e testa a URL
publicada. Também dá para rodar manualmente em *Actions → Deploy → Run workflow*.

A autenticação na AWS é por **OIDC**: o GitHub não guarda chaves de acesso. Configure uma vez:

### 1. Token OIDC pelo ID do repositório

Por padrão o GitHub identifica o repositório pelo nome, e renomeá-lo quebraria o deploy. Com esta customização, o token
usa o **ID numérico**, que não muda se o repositório for renomeado ou transferido:

```bash
REPO=DONO/REPOSITORIO
gh api -X PUT "repos/$REPO/actions/oidc/customization/sub" --input - <<'EOF'
{ "use_default": false, "include_claim_keys": ["repository_id", "ref"] }
EOF
gh api "repos/$REPO/actions/oidc/customization/sub"   # confere
gh api "repos/$REPO" --jq .id                           # ID do repositório
```

Sem o `gh`: crie um token *fine-grained* temporário, só para o repositório, com **Actions: Read and write**, faça o
mesmo `PUT` com `curl` (`Authorization: Bearer <token>`) e apague o token em seguida.

### 2. Bootstrap (local, uma única vez)

Cria o bucket de artefatos, a role do GitHub (só aceita a branch `main` desse ID de repositório) e a role que o
CloudFormation usa para criar a stack:

```bash
# Se a conta já tem o provedor OIDC do GitHub, informe o ARN; senão deixe OidcProviderArn vazio.
OIDC_ARN="$(aws iam list-open-id-connect-providers --query "OpenIDConnectProviderList[?ends_with(Arn,'token.actions.githubusercontent.com')].Arn" --output text)"
aws cloudformation deploy --region sa-east-1 \
  --template-file ci/bootstrap.yaml --stack-name enoque-dev-links-ci \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides GitHubRepositoryId=<ID> OidcProviderArn="$OIDC_ARN"
aws cloudformation describe-stacks --region sa-east-1 --stack-name enoque-dev-links-ci --query "Stacks[0].Outputs" --output table
```

Renomear o repositório depois não exige nada. Só um repositório **novo** (outro ID) exige repetir os passos 1 e 2.

### 3. Secret e variáveis no GitHub

Em *Settings → Secrets and variables → Actions*:

| Tipo | Nome | Valor |
|---|---|---|
| Secret | `ADMIN_TOKEN` | o token do admin |
| Variable | `AWS_ROLE_ARN` | saída `AwsRoleArn` do bootstrap |
| Variable | `CFN_ROLE_ARN` | saída `CfnRoleArn` |
| Variable | `SAM_BUCKET` | saída `SamBucket` |
| Variable | `APP_DOMAIN` | (opcional) ex. `links.seudominio.dev` |
| Variable | `APP_CERTIFICATE_ARN` | (opcional) ARN do certificado em us-east-1 |

### 4. Push na `main`

O primeiro deploy leva uns 10–15 minutos (o CloudFront é o mais lento). Os seguintes, poucos minutos.

### O que a role do GitHub pode fazer

Só pedir mudanças à stack, enviar artefatos, publicar o site e invalidar o cache. Quem cria IAM, Lambda e CloudFront é o
CloudFormation, com uma role limitada aos recursos `enoque-dev-links-*`. A role do GitHub também não pode apagar
`data/*` nem mexer em `avatars/*` no bucket: os links e as fotos continuam sendo do admin.

## Problemas no deploy

- **Falha ao assumir a role (`Not authorized to perform sts:AssumeRoleWithWebIdentity`):** o resumo do run mostra o
  `sub` do token OIDC. Ele precisa bater com o trust da role em `ci/bootstrap.yaml`. Confira se o passo 1 foi feito no
  repositório certo e se o bootstrap recebeu o mesmo ID. Repositórios criados desde julho de 2026 podem receber o
  `sub` com o prefixo `repo:dono@id/nome@id`; o bootstrap já aceita os dois formatos.
- **Falha ao criar o change set:** a role de execução do CloudFormation precisa de permissão no recurso que falhou.
  A mensagem mostra a ação e o recurso; ajuste `ci/bootstrap.yaml` e rode o bootstrap de novo.
- **Teste final avisa que o domínio não responde:** falta o CNAME no Cloudflare (ou ele ainda está propagando).
