#!/usr/bin/env bash
# Envia os arquivos do site (HTML/JS) para o S3. Não sobrescreve seus dados (data/links.json) nem fotos.
# Uso: ./publish-site.sh   (STACK e REGION opcionais)
set -euo pipefail

STACK="${STACK:-enoque-dev-links}"
REGION="${REGION:-sa-east-1}"
DIR="$(cd "$(dirname "$0")" && pwd)"

out() {
  aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
BUCKET="$(out BucketName)"
DIST="$(out DistributionId)"
API="$(out AdminApiUrl)"

# Monta o site numa pasta temporária com a URL da API preenchida
BUILD="$(mktemp -d)"; trap 'rm -rf "$BUILD"' EXIT
cp -R "$DIR/site/." "$BUILD/"
printf 'window.ADMIN_API_URL = "%s";\n' "$API" > "$BUILD/admin/api-config.js"

aws s3 sync "$BUILD" "s3://$BUCKET" --region "$REGION" \
  --exclude "data/*" --exclude "avatars/*" --delete \
  --cache-control "public, max-age=300"

# Primeira publicação: envia os dados iniciais só se ainda não existirem
if ! aws s3api head-object --bucket "$BUCKET" --key data/links.json --region "$REGION" >/dev/null 2>&1; then
  aws s3 cp "$BUILD/data/links.json" "s3://$BUCKET/data/links.json" --region "$REGION" \
    --content-type "application/json; charset=utf-8" --cache-control "public, max-age=60"
  echo "📄 Dados iniciais enviados (data/links.json)"
fi

aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" >/dev/null
echo "✅ Site publicado"
echo "   Página: $(out SiteUrl)"
echo "   Admin:  $(out AdminUrl)"
