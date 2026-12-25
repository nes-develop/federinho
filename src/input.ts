/**
 * Ввод: клавиатура (одна рука на WASD) + экранный джойстик/кнопки для тача.
 * Клавиши:
 *  Движение — WASD / стрелки
 *  Рывок — Shift
 *  Пас — Space / X
 *  Пас вперёд (на ход) — F
 *  Удар (заряд при удержании) — E (альтернатива: J / Z)
 *  Подкат / отбор — Q (альтернатива: K / C)
 *  Смена игрока — Tab / R
 *  Тактика — T
 *  Пауза — Esc / P
 */

export interface InputSample {
  moveX: number;
  moveY: number;
  sprint: boolean;
  pass: boolean;
  through: boolean;
  shoot: boolean;
  slide: boolean;
  switch: boolean;
  tactic: boolean;
}

type TouchAction = 'pass' | 'through' | 'shoot' | 'slide' | 'switch' | 'sprint' | 'tactic';

interface EdgeState {
  pass: boolean;
  through: boolean;
  slide: boolean;
  switch: boolean;
  tactic: boolean;
}

export class InputController {
  private enabled = false;
  private keys = new Set<string>();
  private edges: EdgeState = {
    pass: false,
    through: false,
    slide: false,
    switch: false,
    tactic: false,
  };
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchShoot = false;
  private touchSprint = false;
  private onPause: (() => void) | null = null;

  private readonly keyDownHandler = (e: KeyboardEvent) => this.handleKeyDown(e);
  private readonly keyUpHandler = (e: KeyboardEvent) => this.handleKeyUp(e);
  private readonly blurHandler = () => this.clear();

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.keyDownHandler);
      window.addEventListener('keyup', this.keyUpHandler);
      window.addEventListener('blur', this.blurHandler);
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.clear();
      });
    }
  }

  onPausePressed(cb: (() => void) | null): void {
    this.onPause = cb;
  }

  setEnabled(value: boolean): void {
    this.enabled = value;
    if (!value) this.clear();
  }

  clear(): void {
    this.keys.clear();
    this.edges = { pass: false, through: false, slide: false, switch: false, tactic: false };
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchShoot = false;
    this.touchSprint = false;
  }

  /** Программное нажатие тактики (кнопка в HUD). */
  queueTactic(): void {
    if (this.enabled) this.edges.tactic = true;
  }

  private isGameKey(code: string): boolean {
    return (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space' ||
      code === 'Tab' ||
      code === 'ShiftLeft' ||
      code === 'ShiftRight' ||
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'KeyX' ||
      code === 'KeyE' ||
      code === 'KeyF' ||
      code === 'KeyR' ||
      code === 'KeyJ' ||
      code === 'KeyZ' ||
      code === 'KeyK' ||
      code === 'KeyC' ||
      code === 'KeyQ' ||
      code === 'KeyT'
    );
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.enabled) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    if (e.code === 'Escape' || e.code === 'KeyP') {
      e.preventDefault();
      if (!e.repeat && this.onPause) this.onPause();
      return;
    }
    if (!this.isGameKey(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;

    this.keys.add(e.code);
    switch (e.code) {
      case 'Space':
      case 'KeyX':
        this.edges.pass = true;
        break;
      case 'KeyF':
        this.edges.through = true;
        break;
      case 'KeyQ':
      case 'KeyK':
      case 'KeyC':
        this.edges.slide = true;
        break;
      case 'Tab':
      case 'KeyR':
        this.edges.switch = true;
        break;
      case 'KeyT':
        this.edges.tactic = true;
        break;
      default:
        break;
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (!this.isGameKey(e.code)) return;
    this.keys.delete(e.code);
  }

  private down(...codes: string[]): boolean {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  sample(): InputSample {
    if (!this.enabled) {
      return {
        moveX: 0,
        moveY: 0,
        sprint: false,
        pass: false,
        through: false,
        shoot: false,
        slide: false,
        switch: false,
        tactic: false,
      };
    }

    let x = 0;
    let y = 0;
    if (this.down('KeyA', 'ArrowLeft')) x -= 1;
    if (this.down('KeyD', 'ArrowRight')) x += 1;
    if (this.down('KeyW', 'ArrowUp')) y -= 1;
    if (this.down('KeyS', 'ArrowDown')) y += 1;
    const kl = Math.hypot(x, y);
    if (kl > 1) {
      x /= kl;
      y /= kl;
    }

    // тач-джойстик имеет приоритет, если активен
    const tx = this.touchMoveX;
    const ty = this.touchMoveY;
    const tl = Math.hypot(tx, ty);
    if (tl > 0.12) {
      x = Math.max(-1, Math.min(1, tx));
      y = Math.max(-1, Math.min(1, ty));
    }

    const shoot = this.down('KeyE', 'KeyJ', 'KeyZ') || this.touchShoot;
    const sample: InputSample = {
      moveX: x,
      moveY: y,
      sprint: this.down('ShiftLeft', 'ShiftRight') || this.touchSprint,
      pass: this.edges.pass,
      through: this.edges.through,
      shoot,
      slide: this.edges.slide,
      switch: this.edges.switch,
      tactic: this.edges.tactic,
    };
    this.edges.pass = false;
    this.edges.through = false;
    this.edges.slide = false;
    this.edges.switch = false;
    this.edges.tactic = false;
    return sample;
  }

  /** Навешивает обработчики на тач-управление внутри переданного контейнера. */
  bindTouchControls(root: HTMLElement): void {
    const joystick = root.querySelector<HTMLElement>('[data-joystick]');
    const knob = root.querySelector<HTMLElement>('[data-joystick-knob]');
    if (joystick && knob) {
      let activeId: number | null = null;
      let originX = 0;
      let originY = 0;
      const maxR = 46;
      const update = (clientX: number, clientY: number) => {
        let dx = clientX - originX;
        let dy = clientY - originY;
        const len = Math.hypot(dx, dy);
        if (len > maxR) {
          dx = (dx / len) * maxR;
          dy = (dy / len) * maxR;
        }
        knob.style.transform = `translate(${dx}px, ${dy}px)`;
        this.touchMoveX = dx / maxR;
        this.touchMoveY = dy / maxR;
      };
      const reset = () => {
        activeId = null;
        knob.style.transform = 'translate(0px, 0px)';
        this.touchMoveX = 0;
        this.touchMoveY = 0;
      };
      joystick.addEventListener('pointerdown', (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        activeId = e.pointerId;
        joystick.setPointerCapture(e.pointerId);
        const rect = joystick.getBoundingClientRect();
        originX = rect.left + rect.width / 2;
        originY = rect.top + rect.height / 2;
        update(e.clientX, e.clientY);
      });
      joystick.addEventListener('pointermove', (e) => {
        if (activeId !== e.pointerId) return;
        e.preventDefault();
        update(e.clientX, e.clientY);
      });
      const end = (e: PointerEvent) => {
        if (activeId !== e.pointerId) return;
        reset();
      };
      joystick.addEventListener('pointerup', end);
      joystick.addEventListener('pointercancel', end);
      joystick.addEventListener('lostpointercapture', end);
    }

    const buttons = root.querySelectorAll<HTMLElement>('[data-action]');
    buttons.forEach((btn) => {
      const action = btn.dataset.action as TouchAction;
      const press = (e: PointerEvent) => {
        if (!this.enabled) return;
        e.preventDefault();
        btn.classList.add('pressed');
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // старые браузеры могут не поддерживать capture
        }
        switch (action) {
          case 'pass':
            this.edges.pass = true;
            break;
          case 'through':
            this.edges.through = true;
            break;
          case 'shoot':
            this.touchShoot = true;
            break;
          case 'slide':
            this.edges.slide = true;
            break;
          case 'switch':
            this.edges.switch = true;
            break;
          case 'sprint':
            this.touchSprint = true;
            break;
          case 'tactic':
            this.edges.tactic = true;
            break;
        }
      };
      const release = () => {
        btn.classList.remove('pressed');
        if (action === 'shoot') this.touchShoot = false;
        if (action === 'sprint') this.touchSprint = false;
      };
      btn.addEventListener('pointerdown', press);
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('pointerleave', release);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }
}
