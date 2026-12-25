import { addDays } from './dates';
import { Schedule, ScheduleBooking } from './types';

type Row = [start: string, end: string, client: string, service: string, change?: ScheduleBooking['change']];

// Every name here is invented.
const WEEK: Row[][] = [
  [
    ['09:00', '10:30', 'Ірина Соколенко', 'Манікюр з покриттям'],
    ['11:00', '12:30', 'Марія Левчук', 'Корекція нігтів'],
    ['13:30', '14:30', 'Оксана Гайова', 'Манікюр без покриття'],
    ['15:00', '16:30', 'Дарина Вербицька', 'Педикюр з покриттям'],
    ['17:00', '18:30', 'Софія Криничко', 'Манікюр з покриттям'],
  ],
  [
    ['10:00', '11:30', 'Наталія Бережна', 'Манікюр з покриттям'],
    ['12:00', '14:00', 'Юлія Стеценко', 'Нарощування нігтів'],
    ['14:30', '15:30', 'Анна Мирна', 'Зняття покриття, догляд'],
    ['16:00', '17:30', 'Катерина Ясенова', 'Педикюр з покриттям'],
  ],
  [],
  [
    ['11:00', '12:30', 'Вікторія Дубова', 'Манікюр з покриттям'],
    ['13:00', '14:30', 'Христина Польова', 'Корекція нігтів'],
  ],
  [
    ['09:30', '11:00', 'Олена Калинова', 'Педикюр з покриттям'],
    ['11:30', '13:00', 'Тетяна Річкова', 'Манікюр з покриттям'],
    ['15:00', '16:00', 'Леся Зоряна', 'Манікюр без покриття'],
  ],
  [['12:00', '14:00', 'Поліна Смерека', 'Нарощування нігтів']],
  [
    ['10:00', '11:30', 'Богдана Тиха', 'Манікюр з покриттям'],
    ['12:00', '13:30', 'Ірина Соколенко', 'Педикюр з покриттям'],
    ['14:00', '15:30', 'Яна Лугова', 'Корекція нігтів'],
    ['16:00', '17:00', 'Алла Осіння', 'Зняття покриття, догляд'],
    ['17:30', '19:00', 'Марта Озерна', 'Манікюр з покриттям'],
  ],
  [['13:00', '14:30', 'Дарина Вербицька', 'Манікюр з покриттям']],
];

const BUSY_DAY: Row[] = [
  ['09:00', '10:00', 'Ірина Соколенко', 'Манікюр без покриття'],
  ['10:00', '11:00', 'Богдана Тиха', 'Зняття покриття, догляд'],
  ['11:00', '12:30', 'Марія Левчук', 'Корекція нігтів'],
  ['12:30', '13:30', 'Оксана Гайова', 'Манікюр без покриття'],
  ['13:30', '14:30', 'Олександра Верболозова-Криничанська', 'Манікюр з покриттям і дизайном на всі нігті'],
  ['14:30', '16:00', 'Дарина Вербицька', 'Педикюр з покриттям'],
  ['16:00', '17:00', 'Яна Лугова', 'Манікюр без покриття'],
  ['17:00', '18:30', 'Софія Криничко', 'Манікюр з покриттям'],
  ['18:30', '19:30', 'Марта Озерна', 'Зняття покриття, догляд'],
];

const HARD_NAMES: Row[] = [
  ['09:00', '10:30', 'Ія', ''],
  ['11:00', '12:30', 'Марія Левчук', ''],
  ['11:30', '13:00', 'Анна-Марія Перебийніс-Калиновська', ''],
  ['13:30', '14:30', 'Олександра Верболозова-Криничанська', ''],
  ['13:30', '15:00', 'Соломія', ''],
  ['15:30', '17:00', 'Марія Тестова (подруга Оксани, з донькою Соломією)', '', { kind: 'new' }],
  ['17:30', '19:00', 'Нововерболозівськокриничанська', '', { kind: 'cancelled' }],
];

const shifted = (time: string, by: number) => {
  const min = Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + by;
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
  const real = Number(realTime.slice(0, 2)) * 60 + Number(realTime.slice(3));
  const clock = Math.min(LATEST_CLOCK, Math.max(EARLIEST_CLOCK, real));
  const shift = Math.round((clock - WRITTEN_FOR) / 30) * 30;
  return { time: shifted('00:00', clock), shift: Math.min(180, Math.max(-60, shift)) };
}

export function previewSchedule(state: string, today: string, now: Date, shift: number): Schedule {
  const week = WEEK.map(rows => [...rows]);

  if (state === 'busy') week[0] = BUSY_DAY;
  if (state === 'empty') week[0] = [];
  if (state === 'names') week[0] = HARD_NAMES;
  if (state === 'changes' || state === 'arrived') {
    week[0] = [
      WEEK[0][0],
      WEEK[0][1],
      ['13:30', '14:30', 'Оксана Гайова', 'Манікюр без покриття', { kind: 'cancelled' }],
      ['15:30', '17:00', 'Дарина Вербицька', 'Педикюр з покриттям', {
        kind: 'changed',
        was: { date: today, start: '15:00' },
      }],
      ['17:30', '19:00', 'Софія Криничко', 'Манікюр з покриттям'],
    ];
    week[3] = [...WEEK[3], ['16:00', '17:30', 'Злата Горова', 'Манікюр з покриттям', { kind: 'new' }]];
    week[5] = [...WEEK[5], ['15:00', '16:00', 'Анна Мирна', 'Зняття покриття, догляд', {
      kind: 'changed',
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

  // What GBar is known to give: start, end and client. The service may never come.
  const noService = state !== 'services';
  const noEnd = state === 'time-only';
  const updatedAt =
    state === 'offline' || state === 'stale' ? new Date(now.getTime() - 165 * 60_000) : new Date(now.getTime() - 3 * 60_000);

  return {
    updatedAt: updatedAt.toISOString(),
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
