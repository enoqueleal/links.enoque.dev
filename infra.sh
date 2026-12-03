#!/usr/bin/env bash
# Cria/atualiza a infraestrutura (S3, CloudFront, Lambda) e publica o site.
# Uso:
#   export ADMIN_TOKEN="$(openssl rand -base64 32)"   # guarde no seu gerenciador de senhas!
#   ./infra.sh
# Opcional: STACK=enoque-dev-links REGION=sa-east-1
#   Domínio próprio (os dois juntos; o certificado é ACM em us-east-1, pedido fora da stack):
#   APP_DOMAIN=links.enoque.dev APP_CERTIFICATE_ARN=arn:aws:acm:us-east-1:...
# No CI (saídas do ci/bootstrap.yaml): SAM_BUCKET=<bucket de artefatos> CFN_ROLE_ARN=<role de execução>
#   Sem SAM_BUCKET, o SAM cria/usa a stack aws-sam-cli-managed-default.
set -euo pipefail

: "${ADMIN_TOKEN:?Defina ADMIN_TOKEN (ex.: export ADMIN_TOKEN=\"\$(openssl rand -base64 32)\")}"
[ ${#ADMIN_TOKEN} -ge 16 ] || { echo "ADMIN_TOKEN precisa ter pelo menos 16 caracteres"; exit 1; }
STACK="${STACK:-enoque-dev-links}"
REGION="${REGION:-sa-east-1}"
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

HASH="$(printf '%s' "$ADMIN_TOKEN" | sha256sum | cut -d' ' -f1)"
# Todo parâmetro é sempre enviado: o sam deploy mantém o valor anterior de um parâmetro omitido, então tirar o
# APP_DOMAIN não voltaria ao *.cloudfront.net. Vai num arquivo porque o formato Key=Value não aceita valor vazio.
PARAMS_DIR="$(mktemp -d)"; trap 'rm -rf "$PARAMS_DIR"' EXIT
PARAMS="$PARAMS_DIR/parameters.yaml" # o sam deploy só aceita .yaml/.yml/.json
param() { printf "%s: '%s'\n" "$1" "$(printf '%s' "$2" | sed "s/'/''/g")" >> "$PARAMS"; }
param AdminTokenHash "$HASH"
param DomainName "${APP_DOMAIN:-}"
param CertificateArn "${APP_CERTIFICATE_ARN:-}"

DEPLOY_OPTS=()
if [ -n "${SAM_BUCKET:-}" ]; then DEPLOY_OPTS+=(--s3-bucket "$SAM_BUCKET" --s3-prefix "$STACK"); else DEPLOY_OPTS+=(--resolve-s3); fi
[ -n "${CFN_ROLE_ARN:-}" ] && DEPLOY_OPTS+=(--role-arn "$CFN_ROLE_ARN")

# Tags da stack: o CloudFormation copia para todo recurso que aceita tag (custos por projeto no Cost Explorer)
TAGS=(Application=enoque-dev-links ManagedBy=cloudformation)
[ -n "${GITHUB_REPOSITORY:-}" ] && TAGS+=("Repository=$GITHUB_REPOSITORY")

sam build
sam deploy \
  --stack-name "$STACK" --region "$REGION" \
  "${DEPLOY_OPTS[@]}" --capabilities CAPABILITY_IAM \
  --no-confirm-changeset --no-fail-on-empty-changeset \
  --tags "${TAGS[@]}" \
  --parameter-overrides "file://$PARAMS"

STACK="$STACK" REGION="$REGION" "$DIR/publish-site.sh"

if [ -n "${APP_DOMAIN:-}" ]; then
  CF="$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='CloudFrontDomain'].OutputValue" --output text)"
  echo "🌐 DNS: CNAME $APP_DOMAIN -> $CF (Cloudflare: DNS only, nuvem cinza)"
fi
