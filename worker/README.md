# Loom Push Worker — Guia Completo (Notificações em Segundo Plano)

Este mini **Cloudflare Worker** permite que o **Loom** envie notificações **Web Push nativas** para o seu celular (Android ou iPhone) **mesmo com o app fechado e a tela bloqueada**, respeitando:
- múltiplos horários por hábito (ex.: água às 09:30, 15:00 e 20:30);
- perguntas personalizadas de cada horário;
- seu fuso horário local;
- silenciamento inteligente (para de lembrar quando você já bateu a meta do dia).

Ele roda 100% no **plano gratuito da Cloudflare** (sem precisar cadastrar cartão de crédito).

---

## O que você precisa antes de começar

1. **Uma conta gratuita na Cloudflare** (explicado no Passo 1).
2. **Node.js 20+** instalado no computador (para rodar os comandos do terminal uma única vez e subir o Worker — depois disso ele roda sozinho na nuvem 24/7, sem precisar deixar seu PC ligado).

---

## Passo 1 — Criar a conta gratuita na Cloudflare

1. Acesse [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) e crie sua conta gratuita com e-mail e senha (ou login Google/GitHub).
2. Confirme o e-mail de verificação.
3. Na primeira vez que acessar o menu lateral **Workers & Pages**, escolha um **subdomínio gratuito `*.workers.dev`** (por exemplo: `marlon.workers.dev`). Se perguntarem sobre planos, escolha sempre **Free** (não precisa de cartão).

---

## Passo 2 — Baixar a pasta do projeto no computador

No terminal (PowerShell no Windows, Terminal no Mac/Linux):

```bash
git clone https://github.com/marlon-sb/loom.git
cd loom/worker
npm install
```

---

## Passo 3 — Conectar o terminal à sua conta Cloudflare

```bash
npx wrangler login
```

Isso abrirá uma aba no navegador pedindo para clicar em **Allow** (Autorizar). Depois pode fechar a aba e voltar ao terminal.

---

## Passo 4 — Criar o banco KV (onde fica sua agenda de lembretes)

```bash
npx wrangler kv namespace create LOOM_PUSH_KV
```

O terminal exibirá um bloco parecido com este:

```toml
[[kv_namespaces]]
binding = "LOOM_PUSH_KV"
id = "a1b2c3d4e5f67890abcdef1234567890"
```

Copie o valor de **`id`** e substitua `REPLACE_WITH_YOUR_KV_NAMESPACE_ID` dentro do arquivo `worker/wrangler.toml`.

---

## Passo 5 — Gerar as chaves VAPID (identidade das notificações)

As chaves VAPID são a assinatura criptográfica exigida por Google (Android/Chrome) e Apple (iOS/Safari) para entregar Web Push com segurança:

```bash
npx web-push generate-vapid-keys
```

O terminal imprimirá duas chaves:
- `Public Key`
- `Private Key`

Agora salve as chaves como segredos seguros dentro da Cloudflare (uma por comando — cole a chave quando o terminal pedir e aperte Enter):

```bash
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put VAPID_SUBJECT
```

> Para `VAPID_SUBJECT`, digite `mailto:seu-email@exemplo.com` (exigido pelo protocolo Web Push apenas como contato técnico).

---

## Passo 6 — Publicar o Worker (vai ao ar em segundos)

```bash
npm run deploy
```

No final, o terminal mostrará a URL pública do seu Worker, parecida com:

```text
https://loom-push.<seu-subdominio>.workers.dev
```

Copie essa URL!

---

## Passo 7 — Ligar no Loom (no celular e/ou computador)

> **Importante no iPhone (iOS 16.4+):** primeiro instale o Loom na **Tela de Início** (Safari → Compartilhar → *Adicionar à Tela de Início*) e abra o app **pelo ícone da Tela de Início** — a Apple só libera Web Push em PWAs instalados. No Android (Chrome), funciona tanto no navegador quanto no app instalado.

1. Abra o **Loom** (`https://marlon-sb.github.io/loom/`).
2. Toque na engrenagem (**Preferências e Dados**) → **Lembretes e Notificações**.
3. Toque em **Web Push em segundo plano (Cloudflare Worker)** → **Configurar**.
4. Cole a URL do seu Worker (`https://loom-push.<seu-subdominio>.workers.dev`).
5. Toque em **Ativar Web Push** e aceite a permissão de notificações do sistema.
6. Toque em **Testar push** — em poucos segundos a notificação de teste deve chegar no seu aparelho!

Pronto! A partir daí, sempre que você criar/editar lembretes ou registrar progresso no Loom, ele sincroniza silenciosamente sua agenda com o Worker, e o Cron da Cloudflare verifica a cada minuto para disparar exatamente nos seus horários.

> Se usar o Loom tanto no celular quanto no PC, basta repetir o Passo 7 em cada aparelho onde quiser receber notificações.
