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
  /** Визуальная палитра уменьшенной версии стадиона. */
  colors: StadiumColors;
}

export const STADIUMS: Record<string, StadiumTheme> = {
  'veb-arena': {
    id: 'veb-arena',
    title: 'ВЭБ Арена',
    city: 'Москва',
    colors: {
      background: '#07101f',
      backgroundGlow: '#14263f',
      pitchA: '#2f8a4f',
      pitchB: '#297c46',
      pitchWorn: '#3a9a5c',
      line: '#f4f8f2',
      stands: '#13254a',
      standsDark: '#0c1830',
      standsAccent: '#c81e2f',
      crowd: ['#d7263d', '#1d3f8f', '#f2f5f7', '#e8b23a', '#3c6fd1', '#9aa4b2'],
      board: '#0e1a33',
      boardText: '#f2f5f7',
      // ЦСКА: красно-синие; соперник — «Барселона»: сине-гранатовые.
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
  },
};

export const DEFAULT_STADIUM_ID = 'veb-arena';
