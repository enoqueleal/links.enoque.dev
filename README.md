# links.enoque.dev

Minha página de links, no lugar do Linktree: **sem anúncios, sem tela de espera e hospedada na minha própria conta AWS**.

👉 **https://links.enoque.dev**

## O que tem

- **Página rápida e leve**: um arquivo estático servido pelo CloudFront, que custa centavos por mês.
- **Painel de administração** com prévia ao vivo: troco links, redes, foto, tema e cor e publico com um clique.
- **Métricas próprias e anônimas** (opcionais): visualizações, cliques por link, origem, país e dispositivo, sem cookies.
- **Google Analytics 4** opcional.
- **Zero dependências**: HTML, CSS e JavaScript puros, e Node.js nas funções da AWS.

Faz parte do conjunto de pequenas ferramentas do [enoque.dev](https://enoque.dev).

## Rodar no seu computador

Precisa só do [Node.js](https://nodejs.org) 20 ou mais novo:

```bash
node dev-server.mjs
```

Abra http://localhost:3000 para a página e http://localhost:3000/admin/ para o painel (token `dev-token-local`).
Tudo roda localmente, sem conta na AWS.

## Publicar a sua

O código é aberto: use como base para a sua página. O caminho curto é:

```bash
export ADMIN_TOKEN="$(openssl rand -base64 32)"   # guarde no seu gerenciador de senhas
./infra.sh
```

O passo a passo completo, com domínio próprio e deploy automático pelo GitHub Actions, está nos guias:

| Guia | Para quê |
|---|---|
| [Publicar](docs/deploy.md) | AWS, domínio próprio e GitHub Actions |
| [Uso no dia a dia](docs/operacao.md) | editar links, métricas, Google Analytics, problemas comuns |
| [Como funciona](docs/arquitetura.md) | arquitetura, segurança e estrutura do código |

## Licença

[MIT](LICENSE)
