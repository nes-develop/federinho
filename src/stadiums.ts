export interface StadiumColors {
  background: string;
  backgroundGlow: string;
  pitchA: string;
  pitchB: string;
  pitchWorn: string;
  line: string;
  stands: string;
  standsDark: string;
  standsAccent: string;
  crowd: string[];
  board: string;
  boardText: string;
  homeKit: string;
  homeKitSecondary: string;
  homeKitStroke: string;
  homeNumber: string;
  awayKit: string;
  awayKitSecondary: string;
  awayKitStroke: string;
  awayNumber: string;
  homeGK: string;
  homeGKStroke: string;
  awayGK: string;
  awayGKStroke: string;
  ball: string;
  ballStroke: string;
  activeRing: string;
}

export interface StadiumTheme {
  id: string;
  title: string;
  city: string;
  /** Количество полос газона (визуальное различие стадионов). */
  pitchStripes: number;
  /** Визуальная палитра уменьшенной версии стадиона; правила и физика одинаковы. */
  colors: StadiumColors;
}

interface StadiumInput {
  bg: string;
  glow: string;
  pitchA: string;
  pitchB: string;
  worn: string;
  stands: string;
  standsDark: string;
  accent: string;
  crowd: string[];
  board: string;
  boardText: string;
  stripes: number;
}

function makeStadium(id: string, title: string, city: string, p: StadiumInput): StadiumTheme {
  return {
    id,
    title,
    city,
    pitchStripes: p.stripes,
    colors: {
      background: p.bg,
      backgroundGlow: p.glow,
      pitchA: p.pitchA,
      pitchB: p.pitchB,
      pitchWorn: p.worn,
      line: '#f4f8f2',
      stands: p.stands,
      standsDark: p.standsDark,
      standsAccent: p.accent,
      crowd: p.crowd,
      board: p.board,
      boardText: p.boardText,
      // Наша команда — ЦСКА (красно-синие), соперник — сине-гранатовые (как «Барселона»).
      homeKit: '#d21f3c',
      homeKitSecondary: '#1e4fa3',
      homeKitStroke: '#16264d',
      homeNumber: '#ffffff',
      awayKit: '#1f3f9e',
      awayKitSecondary: '#8f1d4d',
      awayKitStroke: '#101a3a',
      awayNumber: '#ffe9a8',
      homeGK: '#f4b942',
      homeGKStroke: '#9a6a0c',
      awayGK: '#1f9e7a',
      awayGKStroke: '#0d5f48',
      ball: '#ffffff',
      ballStroke: '#2a2f36',
      activeRing: '#ffd23f',
    },
  };
}

export const STADIUMS: Record<string, StadiumTheme> = {
  // Домашний стадион по умолчанию — ЦСКА, красно-синяя палитра.
  'veb-arena': makeStadium('veb-arena', 'ВЭБ Арена', 'Москва', {
    bg: '#07101f',
    glow: '#14263f',
    pitchA: '#2f8a4f',
    pitchB: '#297c46',
    worn: '#3a9a5c',
    stands: '#13254a',
    standsDark: '#0c1830',
    accent: '#c81e2f',
    crowd: ['#d7263d', '#1d3f8f', '#f2f5f7', '#e8b23a', '#3c6fd1', '#9aa4b2'],
    board: '#0e1a33',
    boardText: '#f2f5f7',
    stripes: 8,
  }),
  // «Газпром Арена» — петербургское небо, сине-бело-голубые трибуны.
  'gazprom-arena': makeStadium('gazprom-arena', 'Газпром Арена', 'Санкт-Петербург', {
    bg: '#061622',
    glow: '#0f3550',
    pitchA: '#2d8f61',
    pitchB: '#27855a',
    worn: '#3aa673',
    stands: '#0f3d66',
    standsDark: '#08243f',
    accent: '#63c7f2',
    crowd: ['#63c7f2', '#eaf6ff', '#1c6fa8', '#f2f5f7', '#8ed8ff', '#2f4f7a'],
    board: '#08243f',
    boardText: '#eaf6ff',
    stripes: 10,
  }),
  // «Лукойл Арена» — красно-белые трибуны и тёмный фон.
  'lukoil-arena': makeStadium('lukoil-arena', 'Лукойл Арена', 'Москва', {
    bg: '#170b0e',
    glow: '#3a1015',
    pitchA: '#358a49',
    pitchB: '#2e7d42',
    worn: '#44a05c',
    stands: '#3a1116',
    standsDark: '#20090d',
    accent: '#e53935',
    crowd: ['#e53935', '#f5f5f5', '#111111', '#b71c1c', '#9e9e9e', '#ffcdd2'],
    board: '#1c0b0e',
    boardText: '#f5f5f5',
    stripes: 8,
  }),
  // «РЖД Арена» — зелёно-красные железнодорожные цвета.
  'rzhd-arena': makeStadium('rzhd-arena', 'РЖД Арена', 'Москва', {
    bg: '#07140d',
    glow: '#11341f',
    pitchA: '#2c8a4a',
    pitchB: '#277e43',
    worn: '#3d9b5d',
    stands: '#123c26',
    standsDark: '#0a2416',
    accent: '#d81e2c',
    crowd: ['#2e9e5b', '#d81e2c', '#f2f5f7', '#0f6b3c', '#b0d8bd', '#f2c14e'],
    board: '#0b2618',
    boardText: '#eaf6ee',
    stripes: 8,
  }),
  // «Ак Барс Арена» — бордово-бирюзовая казанская палитра.
  'akbars-arena': makeStadium('akbars-arena', 'Ак Барс Арена', 'Казань', {
    bg: '#0d1218',
    glow: '#22303a',
    pitchA: '#2f8c56',
    pitchB: '#2a804d',
    worn: '#3f9d66',
    stands: '#5a1622',
    standsDark: '#2f0b12',
    accent: '#1fa6a0',
    crowd: ['#c81e3a', '#1fa6a0', '#f2f5f7', '#0f5c57', '#e8b23a', '#7fd1c9'],
    board: '#2a0c12',
    boardText: '#f5f7f8',
    stripes: 10,
  }),
  // «Динамо» — бело-голубая арена.
  'dynamo-arena': makeStadium('dynamo-arena', 'Динамо', 'Москва', {
    bg: '#081226',
    glow: '#1a2f57',
    pitchA: '#2f8a4f',
    pitchB: '#2a7f48',
    worn: '#3d9b60',
    stands: '#102a57',
    standsDark: '#091a38',
    accent: '#ffffff',
    crowd: ['#ffffff', '#2f6fd6', '#0f3d8a', '#c7dcff', '#e8b23a', '#8fb6ee'],
    board: '#0b2148',
    boardText: '#f2f7ff',
    stripes: 8,
  }),
};

export const DEFAULT_STADIUM_ID = 'veb-arena';

export const STADIUM_LIST: StadiumTheme[] = Object.values(STADIUMS);
