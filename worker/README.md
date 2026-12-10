# Loom Push Worker (Notificações em Segundo Plano — Gratuito)

Este mini **Cloudflare Worker** opcional permite que o **Loom** envie notificações **Web Push nativas** para seu Android ou iPhone (PWA instalado na Tela de Início) **mesmo com o app fechado e a tela bloqueada**, respeitando seus múltiplos horários por hábito, fuso horário e silenciamento inteligente.

Tudo roda no **plano gratuito da Cloudflare** (sem cartão de crédito, até 100 mil requisições/dia).

## Passo a passo (~5 minutos)

1. Entre na pasta `worker` e instale as dependências:
   ```bash
   cd worker
   npm install
   ```

2. Faça login na sua conta gratuita da Cloudflare:
   ```bash
   npx wrangler login
   ```

3. Crie o armazenamento KV para guardar sua agenda de lembretes:
   ```bash
   npx wrangler kv namespace create LOOM_PUSH_KV
   ```
   Copie o `id` retornado e substitua `REPLACE_WITH_YOUR_KV_NAMESPACE_ID` em `worker/wrangler.toml`.

4. Gere um par de chaves VAPID (identidade criptográfica das suas notificações):
   ```bash
   npx web-push generate-vapid-keys
   ```

5. Salve as chaves como segredos no Cloudflare:
   ```bash
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY
   npx wrangler secret put VAPID_SUBJECT
   ```
   *(Em `VAPID_SUBJECT`, informe algo como `mailto:seu-email@exemplo.com`.)*

6. Publique o Worker:
   ```bash
   npm run deploy
   ```

7. Copie a URL publicada (ex.: `https://loom-push.seu-subdominio.workers.dev`), abra o **Loom → Preferências (engrenagem) → Lembretes → Web Push em segundo plano**, cole a URL e clique em **Ativar Web Push**!
