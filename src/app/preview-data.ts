import { NEAR_DAYS } from '../check-times';
import { addDays, kyivInstant } from './dates';
import { freshness } from './schedule';
import { Schedule, ScheduleBooking } from './types';

type Row = [start: string, end: string, client: string, service: string, change?: ScheduleBooking['change']];

// Every name here is invented.
const WEEK: Row[][] = [
  [
    ['09:00', '10:30', 'Ірина Соколенко', 'Моделювання брів'],
    ['11:00', '12:30', 'Марія Левчук', 'Ламінування вій'],
    ['13:30', '14:30', 'Оксана Гайова', 'Денний макіяж'],
    ['15:00', '16:30', 'Дарина Вербицька', 'Моделювання брів, Фарбування брів або вій'],
    ['17:00', '18:30', 'Софія Криничко', 'Моделювання брів'],
  ],
  [
    ['10:00', '11:30', 'Наталія Бережна', 'Моделювання брів'],
    ['12:00', '14:00', 'Юлія Стеценко', 'Нарощування вій'],
    ['14:30', '15:30', 'Анна Мирна', 'Вечірній макіяж'],
    ['16:00', '17:30', 'Катерина Ясенова', 'Моделювання брів, Фарбування брів або вій'],
  ],
  [],
  [
    ['11:00', '12:30', 'Вікторія Дубова', 'Моделювання брів'],
    ['13:00', '14:30', 'Христина Польова', 'Ламінування вій'],
  ],
  [
    ['09:30', '11:00', 'Олена Калинова', 'Моделювання брів, Фарбування брів або вій'],
    ['11:30', '13:00', 'Тетяна Річкова', 'Моделювання брів'],
    ['15:00', '16:00', 'Леся Зоряна', 'Денний макіяж'],
  ],
  [['12:00', '14:00', 'Поліна Смерека', 'Нарощування вій']],
  [
    ['10:00', '11:30', 'Богдана Тиха', 'Моделювання брів'],
    ['12:00', '13:30', 'Ірина Соколенко', 'Моделювання брів, Фарбування брів або вій'],
    ['14:00', '15:30', 'Яна Лугова', 'Ламінування вій'],
    ['16:00', '17:00', 'Алла Осіння', 'Вечірній макіяж'],
    ['17:30', '19:00', 'Марта Озерна', 'Моделювання брів'],
  ],
  [['13:00', '14:30', 'Дарина Вербицька', 'Моделювання брів']],
];

const BUSY_DAY: Row[] = [
  ['09:00', '10:00', 'Ірина Соколенко', 'Денний макіяж'],
  ['10:00', '11:00', 'Богдана Тиха', 'Вечірній макіяж'],
  ['11:00', '12:30', 'Марія Левчук', 'Ламінування вій'],
  ['12:30', '13:30', 'Оксана Гайова', 'Денний макіяж'],
  ['13:30', '14:30', 'Олександра Верболозова-Криничанська', 'Моделювання брів, Фарбування брів або вій'],
  ['14:30', '16:00', 'Дарина Вербицька', 'Моделювання брів, Фарбування брів або вій'],
  ['16:00', '17:00', 'Яна Лугова', 'Денний макіяж'],
  ['17:00', '18:30', 'Софія Криничко', 'Моделювання брів'],
  ['18:30', '19:30', 'Марта Озерна', 'Вечірній макіяж'],
];

const HARD_NAMES: Row[] = [
  ['09:00', '10:30', 'Ія', 'Моделювання брів'],
  ['11:00', '12:30', 'Марія Левчук', ''],
  ['11:30', '13:00', 'Анна-Марія Перебийніс-Калиновська', 'Ламінування вій'],
  ['13:30', '15:00', 'Олександра Верболозова-Криничанська', 'Довготривале укладання брів, Фарбування брів або вій, Денний макіяж'],
  ['15:30', '17:00', 'Марія Тестова (подруга Оксани, з донькою Соломією)', 'Вечірній макіяж з накладними віями', { kind: 'new', seq: 1 }],
  ['15:30', '16:30', 'Соломія', 'Моделювання брів, Фарбування брів або вій'],
  ['17:30', '19:00', 'Нововерболозівськокриничанська', 'Ламінування вій', { kind: 'cancelled', seq: 2 }],
];

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const shifted = (time: string, by: number) => {
  const min = minutes(time) + by;
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
};

/** The made-up day is written for this time of day. */
const WRITTEN_FOR = 12 * 60 + 10;
const EARLIEST_CLOCK = 9 * 60 + 40;
const LATEST_CLOCK = 19 * 60 + 40;

/**
 * Keeps the preview alive at any hour: the clock is the real one between 9:40 and 19:40 and stops at
 * those limits, and today's bookings move by up to three hours so that there is always a next client.
 */
export function previewClock(realTime: string): { time: string; shift: number } {
  const clock = Math.min(LATEST_CLOCK, Math.max(EARLIEST_CLOCK, minutes(realTime)));
  const shift = Math.round((clock - WRITTEN_FOR) / 30) * 30;
  return { time: shifted('00:00', clock), shift: Math.min(180, Math.max(-60, shift)) };
}

export function previewSchedule(state: string, today: string, now: Date, shift: number): Schedule {
  const week = WEEK.map(rows => [...rows]);

  if (state === 'busy') week[0] = BUSY_DAY;
  if (state === 'empty') week[0] = [];
  if (state === 'names') week[0] = HARD_NAMES;
  if (state === 'one-change') week[2] = [['13:00', '14:30', 'Злата Горова', 'Моделювання брів', { kind: 'new', seq: 21 }]];
  if (state === 'changes' || state === 'arrived') {
    week[0] = [
      WEEK[0][0],
      WEEK[0][1],
      ['13:30', '14:30', 'Оксана Гайова', 'Денний макіяж', { kind: 'cancelled', seq: 11 }],
      ['15:30', '17:00', 'Дарина Вербицька', 'Моделювання брів, Фарбування брів або вій', {
        kind: 'changed',
        seq: 12,
        was: { date: today, start: '15:00' },
      }],
      ['17:30', '19:00', 'Софія Криничко', 'Моделювання брів'],
    ];
    week[3] = [...WEEK[3], ['16:00', '17:30', 'Злата Горова', 'Моделювання брів', { kind: 'new', seq: 13 }]];
    week[5] = [...WEEK[5], ['15:00', '16:00', 'Анна Мирна', 'Вечірній макіяж', {
      kind: 'changed',
      seq: 14,
      was: { date: addDays(today, 1), start: '14:30' },
    }]];
    week[1] = WEEK[1].filter(([, , client]) => client !== 'Анна Мирна');
  }

  week[0] = week[0].map(([start, end, client, service, change]) => [
    shifted(start, shift), shifted(end, shift), client, service,
    change?.was?.date === today
      ? { ...change, was: { date: today, start: shifted(change.was.start, shift) } }
      : change,
  ]);

  const noService = state === 'no-services';
  const noEnd = state === 'time-only';
  const isOld = ['offline', 'stale', 'settings-late'].includes(state);
  const lastRead = (i: number): Date => {
    if (state === 'settings-night') return kyivInstant(addDays(today, -1), '23:30');
    return new Date(now.getTime() - (isOld ? 165 : i < NEAR_DAYS ? 3 : 13) * 60_000);
  };

  return {
    ...freshness(Object.fromEntries(week.map((_, i) => [addDays(today, i), lastRead(i).toISOString()])), today),
    days: week.map((rows, i) => ({
      date: addDays(today, i),
      bookings: rows.map(([start, end, client, service, change]) => ({
        id: `${i}-${client}`,
        start,
        client,
        ...(!noEnd && { end }),
        ...(!noService && { service }),
        ...(change && { change }),
      })),
    })),
  };
}
