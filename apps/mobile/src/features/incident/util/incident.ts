// Чистая логика экрана инцидента (§7.6): точки графика, хронология.
import type { IncidentDetail, Level } from '@scry/shared';

type Event = IncidentDetail['events'][number];

/** Уровень тревоги 1..3 -> визуальный Level (§11.5): 3 = DANGER, остальные CAUTION. */
export const incidentLevel = (n: number): Level => (n >= 3 ? 'DANGER' : 'CAUTION');

/** Хронология: старые сверху; стабильно для равных `at`. */
export const sortEvents = (events: Event[]): Event[] => [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

/** Смещение события от триггера `from`: `T+1.4 s` (не раньше нуля). */
export const tPlus = (at: string, from: string) => `T+${(Math.max(0, Date.parse(at) - Date.parse(from)) / 1000).toFixed(1)} s`;

/** Секунды между триггером и событием, одна цифра после точки (для озвучки: `1.4`). */
export const tPlusSec = (at: string, from: string) => (Math.max(0, Date.parse(at) - Date.parse(from)) / 1000).toFixed(1);

/** Триггер хронологии: первое `signal`-событие, иначе первое событие (список уже отсортирован); T+ считается от него. */
export const triggerAt = (events: Event[]): string | undefined => (events.find((e) => e.kind === 'signal') ?? events[0])?.at;
