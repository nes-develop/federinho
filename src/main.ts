import './style.css';
import { flushOutbox } from './api';
import { InputController } from './input';
import { sound } from './sound';
import { Renderer, type RenderSnapshot } from './render';
import type { Penalty3DGame } from './penalty3d';
import { RELEASE_NOTES } from './release-notes';
import { DEFAULT_STADIUM_ID, STADIUMS, STADIUM_LIST, type StadiumTheme } from './stadiums';
import {
  MAX_LEVEL,
  STAT_LIST,
  STAT_MAX,
  XP_REASONS,
  availablePoints,
  levelInfo,
  statBonusText,
  statSpent,
  totalXpForLevel,
  type StatId,
  type XpAward,
} from './player';
import {
  DIFFICULTY_NAMES,
  FIXED_DT,
  SCHEME_LIST,
  TACTIC_NAMES,
  TEAM_SIZE,
  abandonMatch,
  createMatch,
  createTraining,
  startTrainingCorner,
  startTrainingDefense,
  startTrainingFreekick,
  startTrainingPenalty,
  step,
  type Difficulty,
  type SchemeId,
  type SimState,
  type TrainingObjectiveId,
} from './sim';
import {
  addMatch,
  downloadLog,
  getDifficulty,
  getLogSummary,
  getProfile,
  getScheme,
  getStadiumId,
  getNickname,
  logEvent,
  logMatchEnd,
  logMatchStart,
  recordMatchXp,
  recordTrainingXp,
  resetPlayerSkills,
  setDifficulty,
  setNickname,
  setScheme,
  setStadiumId,
  spendStatPoint,
  type MatchRecord,
} from './storage';

type ScreenName = 'menu' | 'modes' | 'name' | 'match' | 'result' | 'mobile' | 'player' | 'penalty';

const APP_VERSION = '0.5.0';

const STUBS: Record<string, { title: string; version: string; text: string }> = {
  scenario: {
    title: 'Сценарий дня',
    version: 'v0.6',
    text: 'Один общий челлендж для всех, таблица результатов и короткий повтор яркой секунды.',
  },
  league: {
    title: 'Лига',
    version: 'v0.7',
    text: 'Онлайн 1v1 на серверной симуляции и приватные комнаты по коду для друзей и школы.',
  },
  cup: {
    title: 'Federinho Cup',
    version: 'v0.8',
    text: 'Турнирный режим и события: сетка, расписание и админка для организаторов.',
  },
  online: {
    title: 'Онлайн 1v1',
    version: 'v0.7',
    text: 'Серверная симуляция на том же sim.ts и матчи с другими игроками.',
  },
  room: {
    title: 'Комната по коду',
    version: 'v0.7',
    text: 'Приватная комната для друзей и школы: создай комнату и поделись кодом.',
  },
};

const DIFFICULTY_DESCRIPTIONS: Record<Difficulty, string> = {
  easy: 'Соперник медленнее и почти не прессингует, чаще ошибается в пасах; наш вратарь надёжнее. Для первых матчей.',
  medium: 'Базовый ИИ как сейчас: один прессингующий, средняя скорость и точность.',
  hard: 'Соперник быстрее, агрессивнее прессингует, чаще бьёт и точнее пасует.',
};

const HELP_HTML = `
  <p class="help-lead">Управление как на геймпаде: левая рука — движение и рывок, правая — действия.</p>
  <div class="help-list">
    <div class="help-row"><span>Движение</span><b>WASD / стрелки / стик</b></div>
    <div class="help-row"><span>Рывок (держать, тратит выносливость)</span><b>Shift</b></div>
    <div class="help-row"><span>Пас ближнему по направлению</span><b>K (или Space)</b></div>
    <div class="help-row"><span>Пас вперёд (на ход)</span><b>I</b></div>
    <div class="help-row"><span>Удар с зарядом (держать) при владении</span><b>L</b></div>
    <div class="help-row"><span>Отбор при обороне (когда мяч у соперника)</span><b>L</b></div>
    <div class="help-row"><span>Подкат / отбор при обороне</span><b>J</b></div>
    <div class="help-row"><span>Навес в штрафную при владении</span><b>J</b></div>
    <div class="help-row"><span>Забегание партнёра (стенка / пас на ход)</span><b>O</b></div>
    <div class="help-row"><span>Тактика: прессинг / баланс / назад</span><b>T</b></div>
    <div class="help-row"><span>Пауза</span><b>Esc / P</b></div>
  </div>
  <p>Кнопка J — контекстная: при владении мячом это навес в штрафную на дальнюю штангу (мяч перелетает соперников, управление переходит на партнёра), при обороне — подкат. Кнопка O — забегание: партнёр (или недавний пасовавший для стенки) делает рывок в свободную зону впереди; отдай ему пас на ход кнопкой I. Матч 6+1, два тайма по 90 секунд, ауты ногой, офсайда нет. Удар (держи L) всегда целится в ворота соперника: W/S — выбрать точку в створе (вверх/вниз), A/D двигают игрока и не сбивают прицел; линия прицела и маркер видны на поле. Если бьёшь без подправки — мяч летит в угол подальше от вратаря. Со штрафного и углового исполнитель стоит на месте: W/S — куда бить, A/D — закрутка (линия изгибается), держи L — сила; мяч со стандарта перелетает стенку. Пас и удар сходу: нажми K/I/L, пока мяч ещё летит к тебе после паса партнёра. Партнёры в атаке постоянно открываются. Фолы (промах подкатом, силовое столкновение, игра рукой) → свисток и штрафной со стенкой; мяч за лицевой от защиты → угловой. Смена игрока автоматическая, в том числе на того, кто реально принял мяч. Если наш вратарь поймал мяч — управление на нём: K пас, L вынос. В «Тренировке» мяч, ушедший в аут, возвращается тебе, а штрафной ставится заново.</p>
`;

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('#app не найден');

app.innerHTML = `
  <div class="app">
    <section class="screen menu-screen" id="screen-menu">
      <div class="menu-content">
        <div class="logo">
          <div class="logo-ball" aria-hidden="true">⚽</div>
          <h1>FEDERINHO</h1>
          <p class="tagline">детский онлайн-футбол</p>
          <span class="version-badge">v0.5 · пенальти 3D</span>
        </div>
        <nav class="menu-list" aria-label="Главное меню">
          <button class="menu-btn primary" data-go="modes">
            <span class="menu-btn-title">Играть</span>
            <span class="menu-btn-sub">Против ИИ · 6+1 · ВЭБ Арена</span>
          </button>
          <button class="menu-btn" data-go="player" id="btn-player">
            <span class="menu-btn-title">Мой игрок</span>
            <span class="menu-btn-sub" id="menu-player-sub">Уровень 1</span>
          </button>
          <button class="menu-btn" data-stub="scenario">
            <span class="menu-btn-title">Сценарий дня</span>
            <span class="menu-btn-sub">Скоро появится · v0.6</span>
          </button>
          <button class="menu-btn" data-stub="league">
            <span class="menu-btn-title">Лига</span>
            <span class="menu-btn-sub">Скоро появится · v0.7</span>
          </button>
          <button class="menu-btn" data-stub="cup">
            <span class="menu-btn-title">Federinho Cup</span>
            <span class="menu-btn-sub">Скоро появится · v0.8</span>
          </button>
        </nav>
        <footer class="menu-footer">
          <button class="link-btn" id="btn-help">Как играть</button>
          <button class="link-btn" id="btn-whatsnew">Что нового</button>
          <button class="link-btn" id="btn-log">Лог матчей: <span id="log-count">0</span></button>
        </footer>
      </div>
    </section>

    <section class="screen" id="screen-modes">
      <div class="panel-page">
        <button class="back-btn" data-go="menu">← Назад</button>
        <h2>Играть</h2>
        <p class="page-sub">Выбери режим. В v0.1 доступен матч против ИИ.</p>
        <div class="cards">
          <button class="mode-card active" id="btn-play-ai">
            <div class="mode-card-icon" aria-hidden="true">⚽</div>
            <div class="mode-card-text">
              <h3>Против ИИ</h3>
              <p>Один матч 6+1 на ВЭБ Арене. Два тайма по 90 секунд.</p>
            </div>
            <span class="pill">Играть</span>
          </button>
          <button class="mode-card active" id="btn-training">
            <div class="mode-card-icon" aria-hidden="true">🎯</div>
            <div class="mode-card-text">
              <h3>Тренировка</h3>
              <p>Тренировка: атака и пас, стандарты (штрафные, угловой, пенальти) или оборона и отбор.</p>
            </div>
            <span class="pill">Начать</span>
          </button>
          <button class="mode-card active" id="btn-penalty3d">
            <div class="mode-card-icon" aria-hidden="true">🥅</div>
            <div class="mode-card-text">
              <h3>Пенальти 3D <span class="pill" style="margin-left:6px;vertical-align:middle">v0.5</span></h3>
              <p>Серия из 5 ударов в 3D-режиме: прицелься, набери силу и переиграй вратаря. Вид сзади, отдельный стадион.</p>
            </div>
            <span class="pill">Играть</span>
          </button>
          <button class="mode-card locked" data-stub="online">
            <div class="mode-card-icon" aria-hidden="true">🎮</div>
            <div class="mode-card-text">
              <h3>Онлайн 1v1</h3>
              <p>Игра с другом по сети на одной симуляции.</p>
            </div>
            <span class="pill soon">Скоро · v0.7</span>
          </button>
          <button class="mode-card locked" data-stub="room">
            <div class="mode-card-icon" aria-hidden="true">🔑</div>
            <div class="mode-card-text">
              <h3>Комната по коду</h3>
              <p>Приватный матч для друзей и школы.</p>
            </div>
            <span class="pill soon">Скоро · v0.7</span>
          </button>
          <button class="mode-card locked" data-stub="cup">
            <div class="mode-card-icon" aria-hidden="true">🏆</div>
            <div class="mode-card-text">
              <h3>Federinho Cup</h3>
              <p>Турниры и события внутри игры.</p>
            </div>
            <span class="pill soon">Скоро · v0.8</span>
          </button>
        </div>
      </div>
    </section>

    <section class="screen" id="screen-name">
      <div class="panel-page narrow">
        <button class="back-btn" data-go="modes">← Назад</button>
        <h2>Как тебя зовут?</h2>
        <p class="page-sub">Никнейм нужен для лога матчей. Без регистрации и паролей.</p>
        <form id="name-form" class="name-form" novalidate>
          <label for="name-input" class="sr-only">Никнейм</label>
          <input id="name-input" type="text" maxlength="16" autocomplete="off" autocapitalize="words" spellcheck="false" placeholder="Например, Федя" />
          <p class="field-hint">2–16 символов: буквы, цифры, пробел или дефис</p>
          <div class="difficulty-block">
            <span class="field-label" id="difficulty-label">Сложность ИИ</span>
            <div class="segmented" role="radiogroup" aria-labelledby="difficulty-label">
              <button type="button" class="seg-btn" data-difficulty="easy">Лёгкий</button>
              <button type="button" class="seg-btn" data-difficulty="medium">Средний</button>
              <button type="button" class="seg-btn" data-difficulty="hard">Сложный</button>
            </div>
            <p class="field-hint" id="difficulty-hint"></p>
          </div>
          <div class="difficulty-block">
            <label class="field-label" for="stadium-select">Стадион</label>
            <select id="stadium-select" class="stadium-select"></select>
            <p class="field-hint" id="stadium-hint"></p>
          </div>
          <div class="difficulty-block">
            <label class="field-label" for="scheme-select">Схема</label>
            <select id="scheme-select" class="stadium-select"></select>
            <p class="field-hint" id="scheme-hint"></p>
          </div>
          <p class="field-error" id="name-error" role="alert"></p>
          <button type="submit" class="btn btn-primary btn-big">Начать матч ⚽</button>
        </form>
      </div>
    </section>

    <section class="screen match-screen" id="screen-match">
      <canvas id="game-canvas"></canvas>
      <div class="hud">
        <div class="hud-top">
          <div class="hud-tactic">
            <span class="hud-label">Тактика</span>
            <button class="tactic-btn" id="btn-tactic" title="Сменить тактику (T)">
              <span id="tactic-name">Баланс</span><span class="key-badge">T</span>
            </button>
          </div>
          <div class="scoreboard">
            <div class="score-team home" id="hud-home-name">Игрок</div>
            <div class="score-num" id="hud-score">0 : 0</div>
            <div class="score-team away">ИИ</div>
            <div class="score-meta"><span id="hud-half">1-й тайм</span> · <span id="hud-time">1:30</span></div>
          </div>
          <div class="hud-actions">
            <button class="pause-btn sound-btn" id="btn-sound" title="Звук" aria-label="Звук">🔊</button>
            <button class="pause-btn" id="btn-pause" title="Пауза (Esc)">⏸ Пауза</button>
          </div>
        </div>
        <div class="hud-bottom">
          <div class="hints-panel" id="hints-panel">
            <div class="hint-row"><kbd>WASD</kbd> — движение · <kbd>Shift</kbd> — рывок</div>
            <div class="hint-row"><kbd>K</kbd> / <kbd>Space</kbd> — пас · <kbd>I</kbd> — пас вперёд</div>
            <div class="hint-row"><kbd>L</kbd> — удар / отбор · <kbd>J</kbd> — подкат / навес</div>
            <div class="hint-row"><kbd>O</kbd> — забегание партнёра · <kbd>T</kbd> — тактика</div>
          </div>
          <div class="bars">
            <div class="bar-row"><span class="bar-label">Выносливость</span><div class="bar"><div class="bar-fill stamina" id="bar-stamina"></div></div></div>
            <div class="bar-row charge-row" id="charge-row"><span class="bar-label">Заряд удара</span><div class="bar"><div class="bar-fill charge" id="bar-charge"></div></div></div>
          </div>
        </div>
      </div>
      <div class="restart-hint hidden" id="restart-hint"></div>
      <div class="training-panel hidden" id="training-panel">
        <div class="training-head"><span>Тренировка</span><span id="training-progress">0/5</span></div>
        <div class="training-section" id="training-section-title"></div>
        <ol id="training-list"></ol>
      </div>
      <div class="banner hidden" id="banner">
        <div class="banner-main" id="banner-main"></div>
        <div class="banner-sub" id="banner-sub"></div>
      </div>
      <div class="overlay hidden" id="training-complete-overlay">
        <div class="modal-card">
          <h2>Тренировка пройдена!</h2>
          <p class="page-sub" id="training-complete-sub">Так держать!</p>
          <p class="training-xp" id="training-xp"></p>
          <div class="modal-actions vertical">
            <button class="btn btn-primary" id="btn-training-again">Ещё раз</button>
            <button class="btn" id="btn-training-menu">В меню</button>
          </div>
        </div>
      </div>
      <div class="overlay hidden" id="pause-overlay">
        <div class="modal-card pause-card">
          <h2>Пауза</h2>
          <p class="page-sub" id="pause-score-line">Счёт 0 : 0</p>
          <div class="modal-actions vertical">
            <button class="btn btn-primary" id="btn-resume">Продолжить</button>
            <button class="btn" id="btn-abandon">Завершить матч</button>
          </div>
        </div>
      </div>
      <div class="touch-controls" id="touch-controls">
        <div class="joystick" data-joystick>
          <div class="joystick-base"></div>
          <div class="joystick-knob" data-joystick-knob></div>
        </div>
        <div class="touch-buttons">
          <button class="tbtn small" data-action="run">Забег</button>
          <button class="tbtn small" data-action="sprint">Рывок</button>
          <button class="tbtn small" data-action="through">Вперёд</button>
          <button class="tbtn small" data-action="slide">Подкат</button>
          <button class="tbtn pass" data-action="pass">Пас</button>
          <button class="tbtn shoot" data-action="shoot">Удар</button>
        </div>
      </div>
    </section>

    <section class="screen penalty-screen" id="screen-penalty">
      <canvas id="penalty-canvas"></canvas>
      <div class="penalty-hud">
        <div class="penalty-tag" id="penalty-tag">Пенальти 3D</div>
        <div class="penalty-score">
          <span class="p-label">Удары</span>
          <span class="p-num" id="penalty-shots">0 / 5</span>
          <span class="p-sep">|</span>
          <span class="p-label">Голы</span>
          <span class="p-num" id="penalty-goals">0</span>
        </div>
        <button class="penalty-back" id="penalty-back" type="button">← В меню</button>
        <div class="penalty-banner" id="penalty-banner"></div>
        <div class="penalty-hint">
          <span>WASD / стрелки — прицел · <b>Q</b>/<b>E</b> — закрутка · держи <b>L</b> / <b>Пробел</b> — сила · отпусти — удар</span>
          <span class="penalty-curl" id="penalty-curl">Закрутка: —</span>
          <span class="power-label">Сила</span>
          <span class="power"><i id="penalty-power"></i></span>
        </div>
        <div class="overlay hidden" id="penalty-result-overlay">
          <div class="modal-card">
            <h2>Серия завершена!</h2>
            <p class="page-sub" id="penalty-result-text"></p>
            <div class="modal-actions vertical">
              <button class="btn btn-primary" id="btn-penalty-again">Ещё раз</button>
              <button class="btn" id="btn-penalty-menu">В меню</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="screen" id="screen-result"></section>

    <section class="screen" id="screen-player">
      <div class="panel-page player-page" id="player-page"></div>
    </section>

    <section class="screen" id="screen-mobile">
      <div class="panel-page narrow mobile-stub">
        <div class="logo-ball" aria-hidden="true">📱</div>
        <h2>Federinho на телефоне — скоро</h2>
        <p class="page-sub">Пока игра рассчитана на компьютер: клавиатура и большой экран. Открой ссылку на ПК или ноутбуке — и погнали!</p>
        <p class="page-sub">Мобильная версия уже в планах (тач-управление в бете).</p>
        <button class="btn" id="btn-mobile-beta">Всё равно попробовать (бета)</button>
      </div>
    </section>

    <div class="overlay hidden" id="modal-overlay" role="dialog" aria-modal="true">
      <div class="modal-card">
        <button class="modal-close" id="modal-close" aria-label="Закрыть">×</button>
        <h2 id="modal-title"></h2>
        <div id="modal-body" class="modal-body"></div>
        <div class="modal-actions"><button class="btn btn-primary" id="modal-ok">Понятно</button></div>
      </div>
    </div>
  </div>
`;

function $<T extends HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`Элемент не найден: ${sel}`);
  return el;
}

const resultScreen = $<HTMLElement>('#screen-result');
const playerPage = $<HTMLElement>('#player-page');
const penaltyCanvas = $<HTMLCanvasElement>('#penalty-canvas');
const penaltyTag = $<HTMLElement>('#penalty-tag');
const penaltyShotsEl = $<HTMLElement>('#penalty-shots');
const penaltyGoalsEl = $<HTMLElement>('#penalty-goals');
const penaltyPowerEl = $<HTMLElement>('#penalty-power');
const penaltyCurlEl = $<HTMLElement>('#penalty-curl');
const penaltyBannerEl = $<HTMLElement>('#penalty-banner');
const penaltyResultOverlay = $<HTMLElement>('#penalty-result-overlay');
const penaltyResultText = $<HTMLElement>('#penalty-result-text');
const trainingXpEl = $<HTMLElement>('#training-xp');
const trainingCompleteSub = $<HTMLElement>('#training-complete-sub');
const menuPlayerSub = $<HTMLElement>('#menu-player-sub');
const modalOverlay = $<HTMLElement>('#modal-overlay');
const modalTitle = $<HTMLElement>('#modal-title');
const modalBody = $<HTMLElement>('#modal-body');
const nameForm = $<HTMLFormElement>('#name-form');
const nameInput = $<HTMLInputElement>('#name-input');
const nameError = $<HTMLElement>('#name-error');
const canvas = $<HTMLCanvasElement>('#game-canvas');
const hudScore = $<HTMLElement>('#hud-score');
const hudHalf = $<HTMLElement>('#hud-half');
const hudTime = $<HTMLElement>('#hud-time');
const hudHomeName = $<HTMLElement>('#hud-home-name');
const tacticName = $<HTMLElement>('#tactic-name');
const barStamina = $<HTMLElement>('#bar-stamina');
const barCharge = $<HTMLElement>('#bar-charge');
const chargeRow = $<HTMLElement>('#charge-row');
const restartHint = $<HTMLElement>('#restart-hint');
const banner = $<HTMLElement>('#banner');
const bannerMain = $<HTMLElement>('#banner-main');
const bannerSub = $<HTMLElement>('#banner-sub');
const pauseOverlay = $<HTMLElement>('#pause-overlay');
const pauseScoreLine = $<HTMLElement>('#pause-score-line');
const touchControls = $<HTMLElement>('#touch-controls');
const logCountEl = $<HTMLElement>('#log-count');
const matchScreen = $<HTMLElement>('#screen-match');
const trainingPanel = $<HTMLElement>('#training-panel');
const trainingList = $<HTMLElement>('#training-list');
const trainingProgress = $<HTMLElement>('#training-progress');
const trainingSectionTitle = $<HTMLElement>('#training-section-title');
const trainingCompleteOverlay = $<HTMLElement>('#training-complete-overlay');
const btnAbandon = $<HTMLButtonElement>('#btn-abandon');
const touchShootBtn = document.querySelector<HTMLButtonElement>('.tbtn.shoot');
const touchSlideBtn = document.querySelector<HTMLButtonElement>('.tbtn.slide');

type TrainingSection = 'attack' | 'freekicks' | 'corner' | 'penalty' | 'defense';

interface TrainingObjective {
  id: TrainingObjectiveId;
  title: string;
}

const TRAINING_SECTIONS: Record<TrainingSection, { title: string; objectives: TrainingObjective[] }> = {
  attack: {
    title: 'Атака и пас',
    objectives: [
      { id: 'sprint', title: 'Рывок: пробеги 10 м с мячом, держа Shift' },
      { id: 'pass', title: 'Пас партнёру: нажми K (или Space)' },
      { id: 'through', title: 'Пас вперёд (на ход): нажми I' },
      { id: 'cross', title: 'Навес в штрафную: нажми J при владении мячом' },
      { id: 'goal', title: 'Удар: держи L и отпусти, чтобы забить' },
    ],
  },
  freekicks: {
    title: 'Штрафные',
    objectives: [
      { id: 'freekick', title: 'Штрафной 1 из 2: W/S — прицел, A/D — закрутка, держи L' },
      { id: 'freekick', title: 'Штрафной 2 из 2: забей с фланга' },
    ],
  },
  corner: {
    title: 'Угловой',
    objectives: [
      { id: 'corner', title: 'Угловой: разыграй и забей (K / I / L; до гола или 15 с)' },
    ],
  },
  penalty: {
    title: 'Пенальти',
    objectives: [
      { id: 'penalty', title: 'Пенальти: забей с 8 метров (W/S — угол, L — сила)' },
    ],
  },
  defense: {
    title: 'Оборона — отбор',
    objectives: [
      { id: 'tackle', title: 'Отбор 1 из 4: догони соперника с мячом и нажми L' },
      { id: 'tackle', title: 'Отбор 2 из 4: соперник дальше и быстрее — догони и отбери (L)' },
      { id: 'tackle', title: 'Отбор 3 из 4: не дай увести мяч к воротам — отбери (L)' },
      { id: 'tackleSlide', title: 'Отбор 4 из 4: чистый подкат — отбери мяч кнопкой J' },
    ],
  },
};

let trainingMode = false;
let trainingSection: TrainingSection = 'attack';
let trainingObjectives: TrainingObjective[] = TRAINING_SECTIONS.attack.objectives;
let trainingObjectiveIndex = 0;
let trainingSprintDist = 0;
let trainingLastPos: { x: number; y: number } | null = null;
let pendingTrainingFreekick = false;
let trainingFreekickAttempt = 0;
let trainingFreekickKicked = false;
let trainingFreekickWait = 0;
let trainingFreekickWasShot = false;
let pendingTrainingDefense = false;
const difficultyHint = $<HTMLElement>('#difficulty-hint');
const difficultyButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-difficulty]'),
);

let selectedDifficulty: Difficulty = getDifficulty();
const stadiumSelect = $<HTMLSelectElement>('#stadium-select');
const stadiumHint = $<HTMLElement>('#stadium-hint');
let selectedStadiumId = STADIUMS[getStadiumId()] ? getStadiumId() : DEFAULT_STADIUM_ID;

for (const st of STADIUM_LIST) {
  const opt = document.createElement('option');
  opt.value = st.id;
  opt.textContent = `${st.title} — ${st.city}`;
  stadiumSelect.appendChild(opt);
}
function updateStadiumUi(): void {
  stadiumSelect.value = selectedStadiumId;
  const st = STADIUMS[selectedStadiumId] ?? STADIUMS[DEFAULT_STADIUM_ID]!;
  stadiumHint.textContent = `${st.title}, ${st.city}. Различия визуальные — правила и физика одинаковые.`;
}
stadiumSelect.addEventListener('change', () => {
  selectedStadiumId = STADIUMS[stadiumSelect.value] ? stadiumSelect.value : DEFAULT_STADIUM_ID;
  setStadiumId(selectedStadiumId);
  updateStadiumUi();
});
updateStadiumUi();

const schemeSelect = $<HTMLSelectElement>('#scheme-select');
const schemeHint = $<HTMLElement>('#scheme-hint');
let selectedScheme: SchemeId = (SCHEME_LIST.find((s) => s.id === getScheme())?.id ?? '2-2-2') as SchemeId;
for (const sc of SCHEME_LIST) {
  const opt = document.createElement('option');
  opt.value = sc.id;
  opt.textContent = sc.title;
  schemeSelect.appendChild(opt);
}
function updateSchemeUi(): void {
  schemeSelect.value = selectedScheme;
  const sc = SCHEME_LIST.find((x) => x.id === selectedScheme) ?? SCHEME_LIST[0];
  schemeHint.textContent = sc ? `${sc.title}: ${sc.desc}.` : '';
}
schemeSelect.addEventListener('change', () => {
  const v = schemeSelect.value as SchemeId;
  selectedScheme = SCHEME_LIST.some((x) => x.id === v) ? v : '2-2-2';
  setScheme(selectedScheme);
  updateSchemeUi();
});
updateSchemeUi();

function updateDifficultyUi(): void {
  difficultyButtons.forEach((btn) => {
    const active = btn.dataset.difficulty === selectedDifficulty;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
  difficultyHint.textContent = DIFFICULTY_DESCRIPTIONS[selectedDifficulty];
}

difficultyButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const d = btn.dataset.difficulty;
    if (d === 'easy' || d === 'medium' || d === 'hard') {
      selectedDifficulty = d;
      setDifficulty(d);
      updateDifficultyUi();
    }
  });
});

const input = new InputController();
input.bindTouchControls(touchControls);

const isTouchDevice = (): boolean => {
  try {
    return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  } catch {
    return false;
  }
};
if (isTouchDevice()) document.body.classList.add('touch-device');

let activeStadium: StadiumTheme = STADIUMS[DEFAULT_STADIUM_ID]!;
let activeScheme: SchemeId = '2-2-2';

let screen: ScreenName = 'menu';
let sim: SimState | null = null;
let renderer: Renderer | null = null;
let rafId = 0;
let paused = false;
let accumulator = 0;
let lastFrame = 0;
let prevSnap: RenderSnapshot | null = null;
let matchNickname = '';
let matchLogged = false;
let abandonedFlag = false;
let penaltyGame: Penalty3DGame | null = null;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function destroyPenaltyGame(): void {
  if (penaltyGame) {
    penaltyGame.destroy();
    penaltyGame = null;
  }
  penaltyBannerEl.className = 'penalty-banner';
  penaltyResultOverlay.classList.add('hidden');
}

function showScreen(next: ScreenName): void {
  if (screen === 'penalty' && next !== 'penalty') destroyPenaltyGame();
  if (screen === 'match' && next !== 'match') {
    input.setEnabled(false);
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }
  screen = next;
  document.querySelectorAll<HTMLElement>('.screen').forEach((el) => {
    el.classList.toggle('active', el.id === `screen-${next}`);
  });
  if (next !== 'match') {
    trainingMode = false;
    matchScreen.classList.remove('training-mode');
    trainingPanel.classList.add('hidden');
    trainingCompleteOverlay.classList.add('hidden');
  }
  if (next === 'menu') {
    logCountEl.textContent = String(getLogSummary().matches);
    updateMenuPlayerSub();
  }
  if (next === 'player') {
    renderPlayer();
  }
  if (next === 'name') {
    nameInput.value = getNickname() ?? '';
    nameError.textContent = '';
    selectedDifficulty = getDifficulty();
    updateDifficultyUi();
    selectedStadiumId = STADIUMS[getStadiumId()] ? getStadiumId() : DEFAULT_STADIUM_ID;
    updateStadiumUi();
    selectedScheme = (SCHEME_LIST.find((s) => s.id === getScheme())?.id ?? '2-2-2') as SchemeId;
    updateSchemeUi();
    if (!isTouchDevice()) setTimeout(() => nameInput.focus(), 40);
  }
}

// ---------------------------------------------------------------------------
// Модальные окна
// ---------------------------------------------------------------------------

function openModal(title: string, bodyHtml: string): void {
  modalTitle.textContent = title;
  modalBody.innerHTML = bodyHtml;
  modalOverlay.classList.remove('hidden');
}

function closeModal(): void {
  modalOverlay.classList.add('hidden');
}

function openStub(key: string): void {
  const stub = STUBS[key];
  if (!stub) return;
  openModal(
    stub.title,
    `<p><span class="soon-badge">Скоро появится · ${stub.version}</span></p><p>${stub.text}</p>`,
  );
}

$('#modal-close').addEventListener('click', closeModal);
$('#modal-ok').addEventListener('click', closeModal);
modalOverlay.addEventListener('click', (e) => {
  if (e.target === modalOverlay) closeModal();
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && !modalOverlay.classList.contains('hidden')) {
    e.preventDefault();
    closeModal();
  }
});

// ---------------------------------------------------------------------------
// v0.5 «Пенальти 3D»
// ---------------------------------------------------------------------------

function exitPenaltyToMenu(): void {
  destroyPenaltyGame();
  showScreen('menu');
}

let penaltyLoading = false;

async function startPenalty3D(): Promise<void> {
  if (penaltyLoading) return;
  penaltyLoading = true;
  destroyPenaltyGame();
  const theme = STADIUMS[selectedStadiumId] ?? STADIUMS[DEFAULT_STADIUM_ID]!;
  const colors = theme.colors;
  penaltyTag.textContent = `${theme.title} · Пенальти 3D`;
  penaltyShotsEl.textContent = '0 / 5';
  penaltyGoalsEl.textContent = '0';
  penaltyPowerEl.style.width = '0%';
  penaltyCurlEl.textContent = 'Закрутка: —';
  penaltyCurlEl.className = 'penalty-curl';
  penaltyBannerEl.className = 'penalty-banner';
  penaltyResultOverlay.classList.add('hidden');
  showScreen('penalty');
  // Three.js грузится отдельным чанком только при входе в режим пенальти
  const { Penalty3DGame } = await import('./penalty3d');
  penaltyLoading = false;
  if (screen !== 'penalty') return;
  penaltyGame = new Penalty3DGame({
    canvas: penaltyCanvas,
    homeColors: {
      kit1: colors.homeKit,
      kit2: colors.homeKitSecondary,
      shorts: colors.homeKitStroke,
      socks: colors.homeKit,
    },
    keeperColors: {
      kit1: colors.awayGK,
      kit2: colors.awayGKStroke,
      shorts: '#1b2a3a',
      socks: colors.awayGK,
    },
    onHud: (info) => {
      penaltyShotsEl.textContent = `${Math.min(info.shots, 5)} / 5`;
      penaltyGoalsEl.textContent = String(info.goals);
      penaltyPowerEl.style.width = `${Math.round(info.power * 100)}%`;
      const c = info.curl;
      if (Math.abs(c) < 0.12) {
        penaltyCurlEl.textContent = 'Закрутка: —';
        penaltyCurlEl.className = 'penalty-curl';
      } else {
        const n = Math.max(1, Math.min(3, Math.round(Math.abs(c) * 3)));
        const left = c < 0;
        penaltyCurlEl.textContent = `Закрутка: ${left ? '◀'.repeat(n) : '▶'.repeat(n)} ${left ? 'влево' : 'вправо'}`;
        penaltyCurlEl.className = `penalty-curl active ${left ? 'left' : 'right'}`;
      }
    },
    onBanner: (info) => {
      if (!info) {
        penaltyBannerEl.className = 'penalty-banner';
        penaltyBannerEl.innerHTML = '';
        return;
      }
      penaltyBannerEl.className = `penalty-banner show ${info.kind}`;
      penaltyBannerEl.innerHTML = `${escapeHtml(info.title)}${info.sub ? `<small>${escapeHtml(info.sub)}</small>` : ''}`;
    },
    onShotResolved: (info) => {
      logEvent('penalty3d_shot', {
        outcome: info.outcome,
        goal_number: info.goals,
        shot_number: info.shots,
        power: Math.round(info.power * 100) / 100,
        stadium: theme.id,
      });
    },
    onSeriesEnd: (info) => {
      penaltyResultText.textContent = `Ты забил ${info.goals} из ${info.shots}. ${info.goals >= 4 ? 'Снайпер!' : info.goals >= 2 ? 'Хороший удар!' : 'Ещё потренируемся — и всё получится!'}`;
      penaltyResultOverlay.classList.remove('hidden');
      logEvent('penalty3d_end', { goals: info.goals, shots: info.shots, stadium: theme.id });
    },
    onExitRequest: exitPenaltyToMenu,
  });
  logEvent('penalty3d_start', { stadium: theme.id, nickname: matchNickname || getNickname() || 'Игрок' });
}

$('#btn-penalty3d').addEventListener('click', () => void startPenalty3D());
$('#penalty-back').addEventListener('click', exitPenaltyToMenu);
$('#btn-penalty-menu').addEventListener('click', exitPenaltyToMenu);
$('#btn-penalty-again').addEventListener('click', () => {
  penaltyResultOverlay.classList.add('hidden');
  penaltyBannerEl.className = 'penalty-banner';
  penaltyGame?.resetSeries();
  logEvent('penalty3d_start', { stadium: (STADIUMS[selectedStadiumId] ?? STADIUMS[DEFAULT_STADIUM_ID]!).id });
});

// ---------------------------------------------------------------------------
// v0.4 «Мой игрок»
// ---------------------------------------------------------------------------

function updateMenuPlayerSub(): void {
  const p = getProfile();
  const info = levelInfo(p.totalXp);
  const pts = availablePoints(p.totalXp, p.stats);
  menuPlayerSub.textContent =
    pts > 0
      ? `Уровень ${info.level} · есть ${pts} ${pluralPoints(pts)} характеристик`
      : info.isMax
        ? `Уровень ${MAX_LEVEL} · максимум`
        : `Уровень ${info.level} · ${info.into} / ${info.need} XP`;
}

function renderPlayer(): void {
  const profile = getProfile();
  const info = levelInfo(profile.totalXp);
  const points = availablePoints(profile.totalXp, profile.stats);
  const xpPct = info.isMax ? 100 : Math.min(100, Math.round((info.into / info.need) * 100));
  const statsHtml = STAT_LIST.map((st) => {
    const val = profile.stats[st.id];
    const barPct = Math.round(((val - 1) / (STAT_MAX - 1)) * 100);
    const canAdd = points > 0 && val < STAT_MAX;
    return `<div class="pstat" data-stat-row="${st.id}">
      <div class="pstat-icon" aria-hidden="true">${st.icon}</div>
      <div class="pstat-main">
        <div class="pstat-top"><span class="pstat-name">${st.title}</span><span class="pstat-val">${val} / ${STAT_MAX}</span></div>
        <div class="pstat-bar"><div class="pstat-fill" style="width:${barPct}%"></div></div>
        <div class="pstat-desc">${escapeHtml(st.desc)}${val > 1 ? ` · ${escapeHtml(statBonusText(st.id, val))}` : ''}</div>
      </div>
      <button type="button" class="pstat-plus" data-stat="${st.id}" ${canAdd ? '' : 'disabled'} aria-label="Увеличить: ${st.title}">+</button>
    </div>`;
  }).join('');
  const pointsLine =
    points > 0
      ? `<div class="player-points has-points">Есть <b>${points}</b> ${pluralPoints(points)} характеристик — жми «+»!</div>`
      : `<div class="player-points">Очки характеристик дают за новый уровень: +2 за уровень. Пока всё распределено.</div>`;
  playerPage.innerHTML = `
    <button class="back-btn" data-go="menu">← Назад</button>
    <div class="player-head">
      <div class="player-avatar" aria-hidden="true">⚽</div>
      <div class="player-head-main">
        <h2>Мой игрок</h2>
        <p class="page-sub">Уровень ${info.level}${info.isMax ? ' · максимум' : ''} · всего ${profile.totalXp} / ${totalXpForLevel(MAX_LEVEL)} XP</p>
        <div class="xp-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${info.need || 1}" aria-valuenow="${info.into}">
          <div class="xp-fill" style="width:${xpPct}%"></div>
        </div>
        <p class="field-hint">${info.isMax ? 'Максимальный уровень достигнут!' : `${info.into} / ${info.need} XP до уровня ${info.level + 1}`}</p>
      </div>
    </div>
    ${pointsLine}
    <div class="player-stats">${statsHtml}</div>
    <div class="player-reset-row">
      <button type="button" class="player-reset-btn" id="btn-reset-stats">↺ Сбросить навыки</button>
      <span class="field-hint">Вернёт очки характеристик, уровень и опыт останутся</span>
    </div>
    <div class="player-summary">
      <div><span>Матчей</span><b>${profile.matches}</b></div>
      <div><span>Побед</span><b>${profile.wins}</b></div>
      <div><span>Забито голов</span><b>${profile.goals}</b></div>
    </div>
    <details class="player-help">
      <summary>Как растёт игрок</summary>
      <ul>
        <li>Опыт за матч начисляется только за доигранный матч против ИИ: победа +60, ничья +35, поражение +10, каждый гол +12. Сложность: лёгкий ×0.75, средний ×1.0, сложный ×1.4. Максимум 200 XP за матч.</li>
        <li>Нужно хотя бы 3 действия с мячом (пас, удар, навес или отбор) — за простое стояние опыт не дают.</li>
        <li>Тренировка: за полностью пройденный раздел 1 раз в день (10 XP + 5 за задание), дневной лимит 60 XP.</li>
        <li>Порог уровня: 80 + (уровень−1)×25 XP. За каждый уровень — +2 очка характеристик. Максимум — ${MAX_LEVEL} уровень.</li>
        <li>Бонусы работают для того, кем ты управляешь в матче и на тренировке. Максимум по характеристике — ${STAT_MAX}, общий бонус — до ~12%.</li>
      </ul>
    </details>`;
  playerPage.querySelectorAll<HTMLButtonElement>('.pstat-plus').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stat = btn.dataset.stat as StatId | undefined;
      if (!stat) return;
      spendStatPoint(stat);
      renderPlayer();
      updateMenuPlayerSub();
    });
  });
  playerPage.querySelectorAll<HTMLElement>('[data-go]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const go = btn.dataset.go as ScreenName | undefined;
      if (go) showScreen(go);
    });
  });
  playerPage.querySelector('#btn-reset-stats')?.addEventListener('click', () => {
    if (statSpent(profile.stats) === 0) return;
    openModal(
      'Сбросить навыки?',
      `<p>Все характеристики вернутся к 1, а потраченные очки снова станут свободными. Уровень, опыт и статистика матчей сохранятся.</p>
       <div class="modal-actions">
         <button class="btn" id="btn-reset-cancel">Отмена</button>
         <button class="btn btn-primary" id="btn-reset-confirm">Сбросить</button>
       </div>`,
    );
    document.querySelector('#btn-reset-cancel')?.addEventListener('click', closeModal);
    document.querySelector('#btn-reset-confirm')?.addEventListener('click', () => {
      resetPlayerSkills();
      closeModal();
      renderPlayer();
      updateMenuPlayerSub();
    });
  });
}

// ---------------------------------------------------------------------------
// Навигация меню
// ---------------------------------------------------------------------------

document.querySelectorAll<HTMLElement>('[data-go]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const go = btn.dataset.go as ScreenName | undefined;
    if (go) showScreen(go);
  });
});
document.querySelectorAll<HTMLElement>('[data-stub]').forEach((btn) => {
  btn.addEventListener('click', () => openStub(btn.dataset.stub ?? ''));
});
$('#btn-play-ai').addEventListener('click', () => showScreen('name'));
$('#btn-training').addEventListener('click', () => openTrainingMenu());
$('#btn-training-again').addEventListener('click', () => {
  trainingCompleteOverlay.classList.add('hidden');
  startTraining();
});
$('#btn-training-menu').addEventListener('click', () => {
  trainingCompleteOverlay.classList.add('hidden');
  showScreen('menu');
});
$('#btn-help').addEventListener('click', () => openModal('Как играть', HELP_HTML));

const SEEN_RELEASE_KEY = 'federinho.seenRelease';
function showReleaseNotes(): void {
  const note = RELEASE_NOTES[0];
  if (!note) return;
  const items = note.items.map((it) => `<li>${escapeHtml(it)}</li>`).join('');
  openModal(
    note.title,
    `<p class="page-sub">${escapeHtml(note.date)}</p><ul class="release-list">${items}</ul>`,
  );
  try {
    localStorage.setItem(SEEN_RELEASE_KEY, note.version);
  } catch {
    // ignore
  }
  logEvent('release_notes_shown', { version: note.version });
}
$('#btn-whatsnew').addEventListener('click', showReleaseNotes);
$('#btn-log').addEventListener('click', () => {
  downloadLog();
  logEvent('log_downloaded', { matches: getLogSummary().matches });
});

nameForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = nameInput.value.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 16) {
    nameError.textContent = 'Никнейм должен быть от 2 до 16 символов.';
    return;
  }
  if (!/^[\p{L}\p{N} _-]+$/u.test(name)) {
    nameError.textContent = 'Можно использовать буквы, цифры, пробел, дефис и «_».';
    return;
  }
  nameError.textContent = '';
  setNickname(name);
  startMatch(name);
});

// ---------------------------------------------------------------------------
// Матч
// ---------------------------------------------------------------------------

function startMatch(nickname: string): void {
  matchNickname = nickname;
  trainingMode = false;
  matchScreen.classList.remove('training-mode');
  trainingPanel.classList.add('hidden');
  trainingCompleteOverlay.classList.add('hidden');
  btnAbandon.textContent = 'Завершить матч';
  activeStadium = STADIUMS[selectedStadiumId] ?? STADIUMS[DEFAULT_STADIUM_ID]!;
  activeScheme = selectedScheme;
  sim = createMatch({
    seed: (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) | 0,
    difficulty: selectedDifficulty,
    scheme: selectedScheme,
    playerStats: getProfile().stats,
  });
  matchLogged = false;
  abandonedFlag = false;
  paused = false;
  accumulator = 0;
  prevSnap = null;

  hudHomeName.textContent = nickname;
  pauseOverlay.classList.add('hidden');
  banner.classList.add('hidden');
  restartHint.classList.add('hidden');
  setText(bannerMain, '');
  setText(bannerSub, '');

  logMatchStart({
    nickname,
    stadiumId: activeStadium.id,
    formation: selectedScheme,
    mode: 'ai',
    difficulty: selectedDifficulty,
  });

  showScreen('match');
  renderer = new Renderer(canvas, activeStadium);
  renderer.resize();
  prevSnap = renderer.snapshot(sim);

  input.clear();
  input.setEnabled(true);
  updateHud(sim);
  updateOverlays(sim);

  lastFrame = performance.now();
  if (rafId) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(loop);
}

function openTrainingMenu(): void {
  const items: { id: TrainingSection; icon: string; title: string; desc: string }[] = [
    { id: 'attack', icon: '⚽', title: 'Атака и пас', desc: 'Рывок, пас, пас вперёд, навес J и удар по воротам с вратарём.' },
    { id: 'freekicks', icon: '🎯', title: 'Штрафные', desc: '2 штрафных с разных точек: прицел W/S, закрутка A/D, сила L. При промахе — новая точка.' },
    { id: 'corner', icon: '🚩', title: 'Угловой', desc: 'Разыграй угловой и забей: прострел K, навес I, удар L. До гола или 15 секунд.' },
    { id: 'penalty', icon: '🥅', title: 'Пенальти', desc: 'Удар с 8 метров без стенки: угол W/S, закрутка A/D, сила L.' },
    { id: 'defense', icon: '🛡️', title: 'Оборона — отбор', desc: '4 задания: догони соперника с мячом, он всё быстрее; в конце — чистый подкат J.' },
  ];
  openModal(
    'Тренировка',
    `<p>Выбери раздел тренировки:</p><div class="cards">${items
      .map(
        (it) => `<button class="mode-card active" data-train-section="${it.id}">
          <div class="mode-card-icon" aria-hidden="true">${it.icon}</div>
          <div class="mode-card-text"><h3>${it.title}</h3><p>${it.desc}</p></div>
          <span class="pill">Начать</span>
        </button>`,
      )
      .join('')}</div>`,
  );
  document.querySelectorAll<HTMLElement>('[data-train-section]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sec = btn.dataset.trainSection as TrainingSection;
      closeModal();
      startTraining(sec);
    });
  });
}

function renderTrainingPanel(): void {
  const total = trainingObjectives.length;
  trainingProgress.textContent = `${trainingObjectiveIndex}/${total}`;
  trainingSectionTitle.textContent = `${TRAINING_SECTIONS[trainingSection].title}: ${trainingObjectives[trainingObjectiveIndex]?.title ?? 'Готово!'}`;
  trainingList.innerHTML = trainingObjectives
    .map((o, i) => {
      const done = i < trainingObjectiveIndex;
      const current = i === trainingObjectiveIndex;
      const cls = done ? 'done' : current ? 'current' : 'todo';
      const mark = done ? '✓' : current ? '▶' : '•';
      return `<li class="${cls}"><span>${mark}</span><span>${escapeHtml(o.title)}</span></li>`;
    })
    .join('');
}

function startTraining(section: TrainingSection = 'attack'): void {
  trainingMode = true;
  trainingSection = section;
  trainingObjectives = TRAINING_SECTIONS[section].objectives;
  matchNickname = getNickname() ?? 'Игрок';
  trainingObjectiveIndex = 0;
  trainingSprintDist = 0;
  trainingLastPos = null;
  pendingTrainingFreekick = section === 'freekicks' || section === 'corner' || section === 'penalty';
  pendingTrainingDefense = false;
  trainingFreekickAttempt = 0;
  trainingFreekickKicked = false;
  trainingFreekickWait = 0;
  trainingFreekickWasShot = false;
  activeStadium = STADIUMS[selectedStadiumId] ?? STADIUMS[DEFAULT_STADIUM_ID]!;
  activeScheme = '2-2-2';
  trainingXpEl.textContent = '';
  const s = createTraining({
    seed: (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) | 0,
    playerStats: getProfile().stats,
  });
  if (section === 'defense') startTrainingDefense(s, 0);
  sim = s;
  matchLogged = false;
  abandonedFlag = false;
  paused = false;
  accumulator = 0;
  prevSnap = null;
  logEvent('training_start', { nickname: matchNickname, section });

  matchScreen.classList.add('training-mode');
  trainingPanel.classList.remove('hidden');
  trainingCompleteOverlay.classList.add('hidden');
  btnAbandon.textContent = 'Закончить тренировку';
  renderTrainingPanel();
  pauseOverlay.classList.add('hidden');
  banner.classList.add('hidden');
  restartHint.classList.add('hidden');

  showScreen('match');
  trainingMode = true;
  matchScreen.classList.add('training-mode');
  trainingPanel.classList.remove('hidden');
  renderer = new Renderer(canvas, activeStadium);
  renderer.resize();
  prevSnap = renderer.snapshot(s);
  input.clear();
  input.setEnabled(true);
  updateHud(s);
  updateOverlays(s);
  lastFrame = performance.now();
  if (rafId) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(loop);
}

function advanceTrainingObjective(id: TrainingObjectiveId): void {
  if (!trainingMode || trainingObjectiveIndex >= trainingObjectives.length) return;
  const current = trainingObjectives[trainingObjectiveIndex];
  if (!current || current.id !== id) return;
  trainingObjectiveIndex++;
  trainingSprintDist = 0;
  trainingLastPos = null;
  if (id === 'freekick' || id === 'corner' || id === 'penalty') {
    trainingFreekickAttempt++;
    trainingFreekickWasShot = false;
  }
  const next = trainingObjectives[trainingObjectiveIndex];
  if (next && (next.id === 'freekick' || next.id === 'corner' || next.id === 'penalty')) {
    pendingTrainingFreekick = true;
  }
  if (
    (id === 'tackle' || id === 'tackleSlide') &&
    next &&
    (next.id === 'tackle' || next.id === 'tackleSlide')
  ) {
    pendingTrainingDefense = true;
  }
  renderTrainingPanel();
  if (!next) {
    completeTraining();
  }
}

function completeTraining(): void {
  if (!sim) return;
  matchLogged = true;
  paused = true;
  input.setEnabled(false);
  logEvent('training_complete', {
    nickname: matchNickname,
    duration: Math.round(sim.elapsed * 10) / 10,
    section: trainingSection,
  });
  trainingCompleteSub.textContent = `Раздел «${TRAINING_SECTIONS[trainingSection].title}» пройден. Так держать!`;
  const award = recordTrainingXp(trainingSection, trainingObjectives.length);
  if (award.xp > 0) {
    trainingXpEl.innerHTML = `<b>+${award.xp} XP</b>${award.leveledUp ? ` · 🎉 Новый уровень ${award.levelAfter}! +${award.pointsGained} ${pluralPoints(award.pointsGained)} характеристик` : ''}`;
  } else {
    trainingXpEl.textContent = award.reason ? XP_REASONS[award.reason] : '';
  }
  trainingCompleteOverlay.classList.remove('hidden');
}

function exitTrainingToMenu(): void {
  if (!sim) return;
  logEvent('training_abandoned', { done: trainingObjectiveIndex, section: trainingSection });
  paused = false;
  pauseOverlay.classList.add('hidden');
  trainingCompleteOverlay.classList.add('hidden');
  showScreen('menu');
}

function loop(now: number): void {
  rafId = 0;
  if (screen !== 'match' || !sim || !renderer) return;
  const dtReal = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 1 / 60;
  lastFrame = now;

  if (!paused) {
    accumulator += dtReal;
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < 6) {
      prevSnap = renderer.snapshot(sim);
      step(sim, input.sample());
      accumulator -= FIXED_DT;
      steps++;
      handleSimEvents();
      if (matchLogged) return;
    }
    if (trainingMode && sim.phase === 'playing') {
      if (pendingTrainingFreekick) {
        pendingTrainingFreekick = false;
        trainingFreekickKicked = false;
        trainingFreekickWait = 0;
        trainingFreekickWasShot = false;
        const c0 = trainingObjectives[trainingObjectiveIndex]?.id;
        if (c0 === 'corner') startTrainingCorner(sim, trainingFreekickAttempt);
        else if (c0 === 'penalty') startTrainingPenalty(sim);
        else startTrainingFreekick(sim, trainingFreekickAttempt);
      }
      if (pendingTrainingDefense) {
        pendingTrainingDefense = false;
        startTrainingDefense(sim, trainingObjectiveIndex);
      }
      const active = sim.players[sim.active];
      const cur = trainingObjectives[trainingObjectiveIndex];
      if (
        cur &&
        (cur.id === 'tackle' || cur.id === 'tackleSlide') &&
        !pendingTrainingDefense
      ) {
        const dummy = sim.players[TEAM_SIZE + 5];
        if (sim.ball.owner !== dummy.id) pendingTrainingDefense = true;
      }
      const isSetpieceObj =
        cur && (cur.id === 'freekick' || cur.id === 'corner' || cur.id === 'penalty');
      if (isSetpieceObj && !pendingTrainingFreekick) {
        const isSetpieceRestart =
          sim.restart !== null &&
          (sim.restart.type === 'freekick' || sim.restart.type === 'corner') &&
          sim.restart.team === 0;
        if (!isSetpieceRestart && !sim.restart) {
          if (!trainingFreekickKicked) {
            trainingFreekickKicked = true;
            trainingFreekickWait = 0;
          }
          trainingFreekickWait += dtReal;
          const owner = sim.ball.owner !== null ? sim.players[sim.ball.owner] : null;
          const gkCaught = !!owner && owner.team === 1 && owner.role === 'GK';
          // После паса/розыгрыша со стандарта даём 15 секунд или до гола;
          // быстрый повтор только после прямого удара мимо/в вратаря (не с углового).
          const quickRetry = cur.id !== 'corner' && trainingFreekickWasShot;
          const waitLimit = quickRetry ? 2.8 : 15.0;
          if (trainingFreekickWait > waitLimit || (gkCaught && quickRetry)) {
            trainingFreekickAttempt++;
            pendingTrainingFreekick = true;
            trainingFreekickWasShot = false;
          }
        }
      }
      if (cur && cur.id === 'sprint') {
        if (active.sprinting && sim.ball.owner === active.id) {
          if (trainingLastPos) {
            trainingSprintDist += Math.hypot(
              active.x - trainingLastPos.x,
              active.y - trainingLastPos.y,
            );
          }
        }
        trainingLastPos = { x: active.x, y: active.y };
        if (trainingSprintDist >= 10) advanceTrainingObjective('sprint');
      } else {
        trainingLastPos = null;
      }
    }
    const alpha = Math.min(1, accumulator / FIXED_DT);
    renderer.render(sim, prevSnap, alpha);
    updateHud(sim);
    updateOverlays(sim);
  }

  if (screen === 'match' && !matchLogged) {
    rafId = requestAnimationFrame(loop);
  }
}

function handleSimEvents(): void {
  if (!sim) return;
  const events = sim.events.splice(0);
  for (const ev of events) {
    if (ev.type === 'shot') sound.shot(ev.charge);
    else if (ev.type === 'pass') sound.pass();
    else if (ev.type === 'save') sound.save();
    else if (ev.type === 'post') sound.post();
    else if (ev.type === 'tackle') {
      if (ev.won) sound.tackle();
    } else if (ev.type === 'whistle' || ev.type === 'kickoff') sound.whistle(false);
    else if (ev.type === 'goal') sound.goal();
    else if (ev.type === 'half_end' || ev.type === 'match_end') sound.whistle(true);

    if (ev.type === 'goal') {
      logEvent('goal', {
        team: ev.team === 0 ? 'home' : 'away',
        scorer: ev.scorer,
        minute: ev.minute,
        score_for: sim.score[0],
        score_against: sim.score[1],
        training: trainingMode,
      });
      if (trainingMode && ev.team === 0) {
        const curId = trainingObjectives[trainingObjectiveIndex]?.id;
        if (curId === 'goal' || curId === 'freekick' || curId === 'corner' || curId === 'penalty') {
          advanceTrainingObjective(curId);
        }
      }
    } else if (ev.type === 'tackle') {
      if (trainingMode && ev.team === 0 && ev.won) {
        const curId = trainingObjectives[trainingObjectiveIndex]?.id;
        if (curId === 'tackle') advanceTrainingObjective('tackle');
        else if (curId === 'tackleSlide' && ev.kind === 'slide') {
          advanceTrainingObjective('tackleSlide');
        }
      }
    } else if (ev.type === 'pass') {
      if (
        trainingMode &&
        (trainingObjectives[trainingObjectiveIndex]?.id === 'freekick' || trainingObjectives[trainingObjectiveIndex]?.id === 'penalty')
      ) {
        trainingFreekickWasShot = false;
      }
      if (trainingMode && ev.team === 0) {
        if (ev.cross) advanceTrainingObjective('cross');
        else advanceTrainingObjective(ev.through ? 'through' : 'pass');
      }
    } else if (ev.type === 'shot') {
      if (
        trainingMode &&
        (trainingObjectives[trainingObjectiveIndex]?.id === 'freekick' || trainingObjectives[trainingObjectiveIndex]?.id === 'penalty')
      ) {
        trainingFreekickWasShot = true;
      }
    } else if (ev.type === 'foul') {
      logEvent('foul', {
        team: ev.team === 0 ? 'home' : 'away',
        victim: ev.victim,
        kind: ev.kind,
        x: Math.round(ev.x * 10) / 10,
        y: Math.round(ev.y * 10) / 10,
      });
    } else if (ev.type === 'training_reset') {
      if (
        trainingMode &&
        (trainingObjectives[trainingObjectiveIndex]?.id === 'freekick' ||
          trainingObjectives[trainingObjectiveIndex]?.id === 'corner' ||
          trainingObjectives[trainingObjectiveIndex]?.id === 'penalty') &&
        !pendingTrainingFreekick
      ) {
        pendingTrainingFreekick = true;
      }
    } else if (ev.type === 'setpiece') {
      logEvent('setpiece', {
        piece: ev.piece,
        team: ev.team === 0 ? 'home' : 'away',
        x: Math.round(ev.x * 10) / 10,
        y: Math.round(ev.y * 10) / 10,
      });
    } else if (ev.type === 'half_end') {
      logEvent('half_end', {
        half: ev.half,
        score_for: sim.score[0],
        score_against: sim.score[1],
      });
    } else if (ev.type === 'match_end') {
      if (trainingMode) return;
      finalizeMatch(abandonedFlag);
      return;
    }
  }
}

function finalizeMatch(abandoned: boolean): void {
  if (!sim || matchLogged) return;
  matchLogged = true;
  const scoreFor = sim.score[0];
  const scoreAgainst = sim.score[1];
  const result: MatchRecord['result'] =
    scoreFor > scoreAgainst ? 'win' : scoreFor < scoreAgainst ? 'loss' : 'draw';
  const record = addMatch({
    nickname: matchNickname,
    opponentType: 'ai',
    scoreFor,
    scoreAgainst,
    result,
    duration: Math.round(sim.elapsed * 10) / 10,
    stadiumId: activeStadium.id,
    formation: activeScheme,
    difficulty: selectedDifficulty,
    completed: !abandoned,
    stats: {
      shotsFor: sim.stats.shots[0],
      shotsAgainst: sim.stats.shots[1],
      savesFor: sim.stats.saves[0],
      savesAgainst: sim.stats.saves[1],
      passesFor: sim.stats.passCount[0],
      passesAgainst: sim.stats.passCount[1],
      possessionFor: Math.round(sim.stats.possession[0]),
      possessionAgainst: Math.round(sim.stats.possession[1]),
    },
  });
  logMatchEnd(record);
  const award = recordMatchXp(record, sim.stats.humanActions);
  paused = false;
  pauseOverlay.classList.add('hidden');
  showResult(record, award);
}

function pluralPoints(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'очко';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'очка';
  return 'очков';
}

function showResult(record: MatchRecord, award?: XpAward): void {
  const title =
    record.result === 'win' ? 'ПОБЕДА!' : record.result === 'draw' ? 'НИЧЬЯ' : 'ПОРАЖЕНИЕ';
  const emoji = record.result === 'win' ? '🏆' : record.result === 'draw' ? '🤝' : '💪';
  const abandonedEmoji = '🏁';
  const totalPoss = record.stats.possessionFor + record.stats.possessionAgainst;
  const poss = totalPoss > 0 ? Math.round((record.stats.possessionFor / totalPoss) * 100) : 50;
  const mins = Math.floor(record.duration / 60);
  const secs = Math.round(record.duration % 60);
  const safeName = escapeHtml(record.nickname);
  const recordDifficulty = record.difficulty ?? 'medium';
  const safeDiffName = escapeHtml(DIFFICULTY_NAMES[recordDifficulty] ?? 'Средний');
  let xpHtml = '';
  if (award && award.xp > 0) {
    const info = levelInfo(getProfile().totalXp);
    const nextLine = info.isMax
      ? 'Максимальный уровень!'
      : `Уровень ${info.level} · ${info.into} / ${info.need} XP до следующего`;
    xpHtml = `<div class="result-xp">
      <div class="result-xp-gain">+${award.xp} XP</div>
      ${award.leveledUp ? `<div class="result-levelup">🎉 Новый уровень ${award.levelAfter}! +${award.pointsGained} ${pluralPoints(award.pointsGained)} характеристик</div>` : ''}
      <div class="result-xp-progress">${escapeHtml(nextLine)} · очки — в «Мой игрок»</div>
    </div>`;
  } else if (award && award.reason) {
    xpHtml = `<div class="result-xp muted"><div class="result-xp-progress">${escapeHtml(XP_REASONS[award.reason])}</div></div>`;
  }
  resultScreen.innerHTML = `
    <div class="result-card">
      <div class="result-emoji" aria-hidden="true">${record.completed ? emoji : abandonedEmoji}</div>
      <h2 class="result-title ${record.completed ? record.result : 'draw'}">${record.completed ? title : 'МАТЧ ЗАВЕРШЁН'}</h2>
      ${record.completed ? '' : '<p class="page-sub">Досрочно · результат сохранён</p>'}
      <div class="result-score">
        <span class="home-name">${safeName}</span>
        <span class="score-big">${record.scoreFor} : ${record.scoreAgainst}</span>
        <span class="away-name">ИИ</span>
      </div>
      ${xpHtml}
      <div class="result-stats">
        <div><span>Удары</span><b>${record.stats.shotsFor} : ${record.stats.shotsAgainst}</b></div>
        <div><span>Сейвы вратаря</span><b>${record.stats.savesFor} : ${record.stats.savesAgainst}</b></div>
        <div><span>Владение</span><b>${poss}%</b></div>
        <div><span>Время матча</span><b>${mins}:${String(secs).padStart(2, '0')}</b></div>
      </div>
      <p class="result-meta">${activeStadium.title} · расстановка ${record.formation} · сложность ${safeDiffName} · результат сохранён в локальный лог</p>
      <div class="modal-actions">
        <button class="btn btn-primary btn-big" id="btn-again">Играть ещё</button>
        <button class="btn" id="btn-to-menu">В меню</button>
      </div>
    </div>
  `;
  resultScreen.querySelector('#btn-again')?.addEventListener('click', () => {
    startMatch(record.nickname);
  });
  resultScreen.querySelector('#btn-to-menu')?.addEventListener('click', () => showScreen('menu'));
  showScreen('result');
}

function togglePause(force?: boolean): void {
  if (screen !== 'match' || !sim || matchLogged) return;
  const next = force ?? !paused;
  if (next === paused) return;
  paused = next;
  if (paused) {
    sim.charging = false;
    sim.charge = 0;
    input.setEnabled(false);
    pauseScoreLine.textContent = trainingMode
      ? `${TRAINING_SECTIONS[trainingSection].title} · задание ${Math.min(trainingObjectiveIndex + 1, trainingObjectives.length)} из ${trainingObjectives.length}`
      : `Счёт ${sim.score[0]} : ${sim.score[1]} · ${sim.half === 1 ? '1-й тайм' : '2-й тайм'}`;
    pauseOverlay.classList.remove('hidden');
    updateHud(sim);
  } else {
    pauseOverlay.classList.add('hidden');
    input.setEnabled(true);
    input.clear();
    accumulator = 0;
    lastFrame = performance.now();
  }
}

input.onPausePressed(() => {
  if (screen === 'match') togglePause();
});

const btnSound = $<HTMLButtonElement>('#btn-sound');
function updateSoundBtn(): void {
  btnSound.textContent = sound.isEnabled ? '🔊' : '🔇';
  btnSound.setAttribute('aria-pressed', sound.isEnabled ? 'true' : 'false');
  btnSound.classList.toggle('muted', !sound.isEnabled);
}
updateSoundBtn();
btnSound.addEventListener('click', () => {
  sound.toggle();
  updateSoundBtn();
});
$('#btn-pause').addEventListener('click', () => togglePause(true));
$('#btn-resume').addEventListener('click', () => togglePause(false));
$('#btn-tactic').addEventListener('click', () => {
  if (screen === 'match' && !paused) input.queueTactic();
});
$('#btn-abandon').addEventListener('click', () => {
  if (!sim || matchLogged) return;
  if (trainingMode) {
    exitTrainingToMenu();
    return;
  }
  abandonedFlag = true;
  sim.charging = false;
  sim.charge = 0;
  abandonMatch(sim);
  handleSimEvents();
});

function updateHud(s: SimState): void {
  if (touchShootBtn) {
    const defending = s.ball.owner !== null && s.players[s.ball.owner].team === 1;
    const label = defending ? 'Отбор' : 'Удар';
    if (touchShootBtn.textContent !== label) touchShootBtn.textContent = label;
  }
  if (touchSlideBtn) {
    const owning = s.ball.owner !== null && s.players[s.ball.owner].team === 0;
    const label = owning ? 'Навес' : 'Подкат';
    if (touchSlideBtn.textContent !== label) touchSlideBtn.textContent = label;
  }
  setText(hudScore, `${s.score[0]} : ${s.score[1]}`);
  setText(hudHalf, s.half === 1 ? '1-й тайм' : '2-й тайм');
  setText(hudTime, formatTime(s.halfTimeLeft));
  setText(tacticName, TACTIC_NAMES[s.tactic] ?? 'Баланс');
  const active = s.players[s.active];
  if (active) {
    const st = Math.round(active.stamina);
    barStamina.style.width = `${st}%`;
    barStamina.classList.toggle('mid', st >= 30 && st < 60);
    barStamina.classList.toggle('low', st < 30);
  }
  chargeRow.classList.toggle('visible', s.charging);
  barCharge.style.width = `${Math.round(s.charge * 100)}%`;
}

function updateOverlays(s: SimState): void {
  let main = '';
  let sub = '';
  let showBanner = true;
  if (s.phase === 'kickoff') {
    const n = Math.max(1, Math.ceil(s.phaseTimer));
    main = String(n);
    sub = s.half === 1 && s.elapsed < 0.5 ? 'Приготовься!' : 'Старт!';
  } else if (s.training && s.trainingDefenseActive && s.trainingDefenseCountdown > 0) {
    main = String(Math.max(1, Math.ceil(s.trainingDefenseCountdown)));
    sub = 'Приготовься к отбору!';
  } else if (s.phase === 'halftime') {
    main = 'Перерыв';
    sub = 'Скоро 2-й тайм';
  } else if (s.phase === 'setpiece' && s.restart) {
    const r = s.restart;
    if (r.type === 'freekick') {
      main = 'Штрафной';
      sub = r.team === 0 ? 'Наш штрафной' : 'Штрафной соперника';
    } else {
      main = 'Угловой';
      sub = r.team === 0 ? 'Наш угловой' : 'Угловой соперника';
    }
  } else if (s.phase === 'goal' && s.lastGoal) {
    const g = s.lastGoal;
    main = g.team === 0 ? 'ГОЛ!' : 'ГОЛ ИИ';
    sub = s.training
      ? g.team === 0
        ? 'Отличный удар!'
        : 'Мяч в воротах'
      : g.ownGoal
        ? 'Автогол'
        : g.team === 0
          ? `Забивает ${matchNickname}`
          : 'Забивает ИИ';
  } else {
    showBanner = false;
  }
  banner.classList.toggle('hidden', !showBanner);
  if (showBanner) {
    banner.dataset.kind = s.phase;
    setText(bannerMain, main);
    setText(bannerSub, sub);
  }

  const r = s.restart;
  let hint = '';
  if (trainingMode && s.trainingDefenseActive && !r) {
    const curId = trainingObjectives[trainingObjectiveIndex]?.id;
    if (curId === 'tackleSlide') {
      hint = isTouchDevice()
        ? 'Чистый подкат: подойди к сопернику и нажми ПОДКАТ'
        : 'Чистый подкат: подойди к сопернику и нажми J рядом с мячом';
    } else {
      hint = isTouchDevice()
        ? 'Отбор: догони соперника (Рывок) и нажми ОТБОР (L)'
        : 'Отбор: догони соперника (Shift) и нажми L рядом с мячом';
    }
  }
  if (!hint && s.phase === 'playing' && r && r.team === 0 && r.taker === s.active) {
    const touch = isTouchDevice();
    if (r.type === 'kickoff') {
      hint = touch ? 'Разыграй мяч: ПАС или УДАР' : 'Разыграй мяч: K — пас, зажми L — удар';
    } else if (r.type === 'kickin') {
      hint = touch
        ? 'Аут ногой: подойди к мячу и нажми ПАС или УДАР'
        : 'Аут ногой: подойди к мячу и нажми K (пас) или зажми L (удар)';
    } else if (r.type === 'freekick') {
      hint = touch
        ? 'Штрафной: стик — куда и закрутка, УДАР (держи) — сила. ПАС / ВПЕРЁД тоже работают'
        : 'Штрафной: W/S — двигай прицел в створе, A/D — закрутка (линия изгибается), держи L — сила. Мяч перелетает стенку';
    } else if (r.type === 'corner') {
      hint = touch
        ? 'Угловой: стик — куда и закрутка, УДАР (держи) — сила, ВПЕРЁД — навес'
        : 'Угловой: W/S — куда, A/D — закрутка, держи L — удар; I — навес, K — прострел';
    } else {
      hint = touch ? 'Удар от ворот: нажми ПАС или УДАР' : 'Удар от ворот: K — пас, зажми L — удар';
    }
  }
  // Подсказка-фидбек при забегании по O
  if (!hint && s.phase === 'playing' && !s.restart) {
    const runner = s.players.find((p) => p.team === 0 && p.role !== 'GK' && p.runTimer > 0);
    if (runner) {
      hint = isTouchDevice()
        ? `Забегание: №${runner.number} открывается — пас на ход (ВПЕРЁД)`
        : `Забегание: №${runner.number} открывается — отдай пас на ход (I)`;
    }
  }
  const ballOwner = s.ball.owner !== null ? s.players[s.ball.owner] : null;
  if (
    s.phase === 'playing' &&
    !r &&
    ballOwner &&
    ballOwner.team === 0 &&
    ballOwner.role === 'GK' &&
    ballOwner.id === s.active
  ) {
    hint = isTouchDevice()
      ? 'Вратарь с мячом: ПАС — отдать, УДАР (держи) — выбить'
      : 'Вратарь с мячом: K — пас, зажми L — выбить';
  }
  restartHint.classList.toggle('hidden', !hint);
  if (hint) setText(restartHint, hint);
}

window.addEventListener('resize', () => {
  if (screen === 'match') renderer?.resize();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && screen === 'match' && !paused) togglePause(true);
});

// ---------------------------------------------------------------------------
// Старт приложения
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    __federinho?: {
      getState: () => SimState | null;
      getScreen: () => ScreenName;
      input: InputController;
    };
  }
}

if (import.meta.env.DEV) {
  window.__federinho = {
    getState: () => sim,
    getScreen: () => screen,
    input,
  };
}

const isMobileDevice = (() => {
  try {
    const ua = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    return ua || (coarse && window.innerWidth < 820);
  } catch {
    return false;
  }
})();
$('#btn-mobile-beta').addEventListener('click', () => showScreen('menu'));

logEvent('session_start', { version: APP_VERSION });
showScreen(isMobileDevice ? 'mobile' : 'menu');
if (!isMobileDevice) {
  try {
    if (localStorage.getItem(SEEN_RELEASE_KEY) !== APP_VERSION) {
      setTimeout(() => {
        if (screen === 'menu' && modalOverlay.classList.contains('hidden')) showReleaseNotes();
      }, 700);
    }
  } catch {
    // ignore
  }
}
void flushOutbox();
setInterval(() => void flushOutbox(), 5000);
window.addEventListener('online', () => void flushOutbox());
