# Como funciona

[← Voltar ao README](../README.md)

## Arquitetura

```
Visitante ──► CloudFront ──► S3 privado (OAC): index.html, assets/, data/links.json, avatars/
          └─► CloudFront /api/e ──► Lambda de coleta (Function URL só para o CloudFront) ──► DynamoDB
Você (/admin/) ──► Lambda de admin (Function URL + token) ──► grava o links.json, a foto e invalida o cache
```

Infraestrutura em [AWS SAM](https://docs.aws.amazon.com/serverless-application-model/) (`template.yaml`), região padrão `sa-east-1`.
As Lambdas usam Node.js 22 e só o AWS SDK que já vem no runtime. O front é HTML/CSS/JS puro, sem build.

**Por que JSON no S3, e não um banco?** Cada visita lê um arquivo estático em cache no CloudFront: não roda Lambda nem
banco de dados. A Lambda de admin só roda quando você clica em **Publicar**. Com o versionamento do S3, cada versão do
`links.json` fica guardada por 90 dias.

## Métricas próprias

- A página envia 1 evento ao abrir e 1 a cada clique (`fetch` com `keepalive`, que não atrasa nada).
- A Lambda de coleta soma +1 em contadores diários no DynamoDB. **Não guarda IP nem eventos crus.**
  Visitante único = hash de IP + navegador + data, que muda todo dia; as marcas expiram sozinhas em 3 dias.
- Robôs, prévias de redes sociais e IDs de links que não existem na página são ignorados.
- A Lambda de coleta só pode ser chamada pelo CloudFront (Function URL com `AWS_IAM` + OAC).
- Desligadas, a página para de enviar e a Lambda fica com **concorrência reservada 0**: não executa nem gera custo.

## Segurança

- O bucket é privado. Só o CloudFront lê (via OAC) e só a Lambda de admin escreve, e apenas em `data/links.json` e `avatars/*`.
- A Lambda guarda só o **hash SHA-256** do token, compara em tempo constante e atrasa as respostas quando o token está errado.
- Tudo que chega ao admin é validado: só URLs `https`, `http`, `mailto` e `tel` (bloqueia `javascript:`), tamanhos
  limitados e a foto conferida pelos bytes (JPG, PNG ou WebP de até 2 MB).
- O CORS do admin só aceita o domínio do CloudFront e o domínio próprio.
- Textos entram na página sempre como texto; só os ícones SVG fixos de `assets/icons.js` entram como HTML.
- O deploy pelo GitHub não usa chaves de acesso (OIDC), e a role do GitHub não pode apagar os links nem as fotos.
  Detalhes em [Publicar](deploy.md#deploy-pelo-github-actions).

Riscos aceitos: qualquer pessoa pode inflar as visualizações chamando `/api/e` (os únicos são deduplicados; a saída é
desligar a coleta ou pôr um WAF), e a URL da Lambda de admin é pública (protegida por um token de 256 bits, com custo
limitado pela concorrência).

## Estrutura do código

```
site/index.html          página pública (lê data/links.json)
site/admin/index.html    painel de administração (editor + métricas)
site/assets/             ícones SVG compartilhados e a foto inicial
site/data/links.json     dados iniciais (enviados só no 1º deploy)
lambda/                  API de administração
track/                   coleta de métricas
template.yaml            infraestrutura (AWS SAM)
infra.sh                 cria/atualiza a infraestrutura e publica o site
publish-site.sh          publica só o site (não mexe nos dados)
dev-server.mjs           servidor local (página + admin + métricas, sem AWS)
ci/bootstrap.yaml        roles OIDC + bucket de artefatos para o GitHub Actions (rodar 1x)
.github/workflows/       checagens em PR + deploy na main
docs/                    estes guias
```

### API de administração

| Rota | O que faz |
|---|---|
| `GET /ping` | confere o token |
| `POST /save` | valida e grava o `links.json`, liga/desliga a coleta e invalida o cache |
| `POST /avatar` | recebe a foto (JPG, PNG ou WebP, até 2 MB) e grava em `avatars/` |
| `GET /stats?days=N` | métricas do período (`0` = todo o período) |

Coleta: `GET /api/e?t=v|c&l=<id do link>&r=<site de origem>&us=<utm_source>`.
