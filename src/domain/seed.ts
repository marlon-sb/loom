import { addDays, getWeekday, makeEntryId, todayKey } from './dates';
import type { Habit, HabitEntry } from './types';

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function createDemoDataset(referenceToday: string = todayKey()): {
  habits: Habit[];
  entries: HabitEntry[];
} {
  const createdAt = addDays(referenceToday, -68);
  const habits: Habit[] = [
    {
      id: 'demo-meditacao',
      name: 'Meditar 10 min',
      question: 'Começou a manhã com 10 minutos de silêncio?',
      type: 'boolean',
      color: 'sage',
      timeOfDay: 'morning',
      frequency: { kind: 'daily' },
      reminders: [
        {
          id: 'rem-demo-med-1',
          time: '08:00',
          message: 'Já separou 10 minutos de silêncio nesta manhã?',
          enabled: true,
        },
      ],
      sortOrder: 0,
      archived: false,
      createdAt,
    },
    {
      id: 'demo-agua',
      name: 'Beber água',
      question: 'Quantos litros de água você bebeu hoje?',
      type: 'numeric',
      color: 'slate',
      timeOfDay: 'anytime',
      frequency: { kind: 'daily' },
      targetValue: 2.5,
      targetType: 'at_least',
      unit: 'L',
      quickStep: 0.5,
      reminders: [
        {
          id: 'rem-demo-agua-1',
          time: '09:30',
          message: 'Quanto de água você bebeu pela manhã até agora?',
          enabled: true,
        },
        {
          id: 'rem-demo-agua-2',
          time: '15:00',
          message: 'E à tarde, quanto de água já foi hoje?',
          enabled: true,
        },
        {
          id: 'rem-demo-agua-3',
          time: '20:30',
          message: 'Fechamento da noite: quantos litros de água no total?',
          enabled: true,
        },
      ],
      sortOrder: 1,
      archived: false,
      createdAt,
    },
    {
      id: 'demo-treino',
      name: 'Treino de força',
      question: 'Fez o treino programado?',
      type: 'boolean',
      color: 'terracotta',
      timeOfDay: 'morning',
      frequency: { kind: 'weekdays', days: [1, 3, 5] },
      sortOrder: 2,
      archived: false,
      createdAt,
    },
    {
      id: 'demo-caminhada',
      name: 'Caminhada pós-almoço',
      question: 'Deu uma volta ao ar livre depois do almoço?',
      type: 'boolean',
      color: 'olive',
      timeOfDay: 'afternoon',
      frequency: { kind: 'times_per_week', count: 4 },
      sortOrder: 3,
      archived: false,
      createdAt,
    },
    {
      id: 'demo-cafe',
      name: 'Limite de café',
      question: 'Quantas xícaras de café tomou hoje?',
      type: 'numeric',
      color: 'amber',
      timeOfDay: 'afternoon',
      frequency: { kind: 'daily' },
      targetValue: 2,
      targetType: 'at_most',
      unit: 'xíc',
      quickStep: 1,
      sortOrder: 4,
      archived: false,
      createdAt,
    },
    {
      id: 'demo-leitura',
      name: 'Ler antes de dormir',
      question: 'Quantas páginas você leu à noite?',
      type: 'numeric',
      color: 'teal',
      timeOfDay: 'evening',
      frequency: { kind: 'daily' },
      targetValue: 20,
      targetType: 'at_least',
      unit: 'pág',
      quickStep: 10,
      sortOrder: 5,
      archived: false,
      createdAt,
    },
    {
      id: 'demo-telas',
      name: 'Sem celular na cama',
      question: 'Deixou o celular carregando fora da cama?',
      type: 'boolean',
      color: 'plum',
      timeOfDay: 'evening',
      frequency: { kind: 'daily' },
      sortOrder: 6,
      archived: false,
      createdAt,
    },
  ];

  const rand = seededRand(4209);
  const entries: HabitEntry[] = [];
  const nowIso = new Date().toISOString();

  const meditationNotes = [
    'Mente bem agitada hoje, mas 10 min de respiração acalmaram.',
    'Fiz na varanda com sol da manhã — melhor sessão da semana.',
    'Acordei atrasado, fiz respiração guiada de 10 min antes do café.',
    'Dia de descanso em viagem.',
  ];
  const workoutNotes = [
    'Subi carga no agachamento, boa energia.',
    'Treino mais curto, foco em mobilidade e core.',
    'Dor leve no ombro — optei por descansar hoje.',
  ];
  const readingNotes = [
    'Capítulo excelente, difícil largar o livro.',
    'Li 15 páginas e bateu sono cedo.',
    'Terminei o livro! Começo o próximo amanhã.',
  ];

  for (let offset = 65; offset >= 0; offset--) {
    const date = addDays(referenceToday, -offset);
    const wd = getWeekday(date);
    const isToday = offset === 0;

    // 1. Meditar (high consistency, one recent skipped day with note, done today)
    if (offset === 5) {
      entries.push({
        id: makeEntryId('demo-meditacao', date),
        habitId: 'demo-meditacao',
        date,
        status: 'skipped',
        note: 'Viagem cedo — dia de descanso consciente.',
        updatedAt: nowIso,
      });
    } else if (isToday || offset <= 4 || rand() < (wd === 0 || wd === 6 ? 0.76 : 0.88)) {
      entries.push({
        id: makeEntryId('demo-meditacao', date),
        habitId: 'demo-meditacao',
        date,
        status: 'done',
        note:
          offset === 2
            ? meditationNotes[1]
            : offset === 9
              ? meditationNotes[0]
              : offset === 18
                ? meditationNotes[2]
                : undefined,
        updatedAt: nowIso,
      });
    }

    // 2. Água (numeric at_least 2.5L — today partial 1.5L so user sees live progress!)
    if (isToday) {
      entries.push({
        id: makeEntryId('demo-agua', date),
        habitId: 'demo-agua',
        date,
        status: 'partial',
        value: 1.5,
        updatedAt: nowIso,
      });
    } else {
      const r = rand();
      if (r < 0.72) {
        const val = r < 0.35 ? 2.5 : 3;
        entries.push({
          id: makeEntryId('demo-agua', date),
          habitId: 'demo-agua',
          date,
          status: 'done',
          value: val,
          updatedAt: nowIso,
        });
      } else if (r < 0.9) {
        entries.push({
          id: makeEntryId('demo-agua', date),
          habitId: 'demo-agua',
          date,
          status: 'partial',
          value: 1.5,
          note: offset === 4 ? 'Dia corrido fora de casa, esqueci a garrafa.' : undefined,
          updatedAt: nowIso,
        });
      }
    }

    // 3. Treino (Mon/Wed/Fri)
    if (wd === 1 || wd === 3 || wd === 5) {
      if (offset === 7) {
        entries.push({
          id: makeEntryId('demo-treino', date),
          habitId: 'demo-treino',
          date,
          status: 'skipped',
          note: workoutNotes[2],
          updatedAt: nowIso,
        });
      } else if (!isToday && rand() < 0.85) {
        entries.push({
          id: makeEntryId('demo-treino', date),
          habitId: 'demo-treino',
          date,
          status: 'done',
          note:
            offset === 2 || offset === 3
              ? workoutNotes[0]
              : offset === 14
                ? workoutNotes[1]
                : undefined,
          updatedAt: nowIso,
        });
      } else if (isToday) {
        entries.push({
          id: makeEntryId('demo-treino', date),
          habitId: 'demo-treino',
          date,
          status: 'done',
          note: 'Treino completo antes das 8h.',
          updatedAt: nowIso,
        });
      }
    }

    // 4. Caminhada pós-almoço (4x por semana)
    if (!isToday && rand() < 0.58) {
      entries.push({
        id: makeEntryId('demo-caminhada', date),
        habitId: 'demo-caminhada',
        date,
        status: 'done',
        note: offset === 3 ? '20 min ouvindo podcast no parque.' : undefined,
        updatedAt: nowIso,
      });
    }

    // 5. Limite de café (at_most 2)
    if (!isToday) {
      const r = rand();
      const cups = r < 0.55 ? 2 : r < 0.82 ? 1 : 3;
      entries.push({
        id: makeEntryId('demo-cafe', date),
        habitId: 'demo-cafe',
        date,
        status: cups <= 2 ? 'done' : 'partial',
        value: cups,
        note: cups > 2 && offset === 6 ? 'Terceiro café às 17h atrapalhou o sono.' : undefined,
        updatedAt: nowIso,
      });
    }

    // 6. Leitura antes de dormir (20 pág)
    if (!isToday) {
      const r = rand();
      if (r < 0.74) {
        const pages = r < 0.4 ? 20 : r < 0.65 ? 30 : 25;
        entries.push({
          id: makeEntryId('demo-leitura', date),
          habitId: 'demo-leitura',
          date,
          status: 'done',
          value: pages,
          note:
            offset === 1
              ? readingNotes[0]
              : offset === 11
                ? readingNotes[2]
                : undefined,
          updatedAt: nowIso,
        });
      } else if (r < 0.88) {
        entries.push({
          id: makeEntryId('demo-leitura', date),
          habitId: 'demo-leitura',
          date,
          status: 'partial',
          value: 10,
          note: offset === 8 ? readingNotes[1] : undefined,
          updatedAt: nowIso,
        });
      }
    }

    // 7. Sem celular na cama
    if (!isToday && rand() < (wd === 5 || wd === 6 ? 0.52 : 0.74)) {
      entries.push({
        id: makeEntryId('demo-telas', date),
        habitId: 'demo-telas',
        date,
        status: 'done',
        updatedAt: nowIso,
      });
    }
  }

  return { habits, entries };
}
