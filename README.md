# Loom — Rastreador de Hábitos

Um rastreador de hábitos pessoal, minimalista, tátil e **100% offline (PWA)** — inspirado na simplicidade e no algoritmo de força do **Loop Habit Tracker**, com visual refinado (claro *Papel Quente* e escuro *Grafite Suave*) e três diferenciais práticos:

- **Períodos do dia:** organize sua rotina em *Manhã*, *Tarde*, *Noite* e *Qualquer hora* (ou alterne para lista única em 1 toque).
- **Estado `Pulado / Descanso`:** registre dias de descanso consciente sem quebrar sua sequência nem penalizar a força do hábito.
- **Notas rápidas no check-in:** adicione contexto curto em qualquer dia (toque longo no celular ou clique direito no PC) e acompanhe tudo no **Diário de notas** de cada hábito.
- **Lembretes em múltiplos horários:** configure 1 ou vários horários no mesmo dia com perguntas personalizadas por horário (ex.: água de manhã, à tarde e à noite), silenciamento inteligente ao bater a meta, lembrete diário geral, exportação `.ics` para Google Agenda/Calendário e suporte pronto para **Web Push em segundo plano** via Cloudflare Worker gratuito (veja [`worker/README.md`](./worker/README.md)).
- **Privacidade total:** todos os dados ficam no dispositivo (IndexedDB), com exportação/importação em **JSON** e exportação **CSV**.

## Instalar no celular (PWA)

1. Abra o link do GitHub Pages do repositório no navegador do celular.
2. **Android (Chrome):** menu `⋮` → **Instalar app** (ou *Adicionar à tela inicial*).
3. **iPhone (Safari):** botão **Compartilhar** → **Adicionar à Tela de Início**.

## Desenvolvimento local

```bash
npm install
npm run dev
```

### Testes e build

```bash
npm test
npm run lint
npm run build
```
