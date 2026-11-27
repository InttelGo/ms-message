import { Inject, Injectable, Logger } from '@nestjs/common';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { BadRequest } from '../common/exceptions';
import { APP_CONFIG, AppConfig } from '../config/env';

interface Range {
  start: string;
  end: string;
}
export interface Schedule {
  timezone?: string;
  days?: Record<string, { active?: boolean; ranges?: Range[] }>;
}

const WEEKDAYS: Record<string, string> = {
  lunes: 'monday',
  monday: 'monday',
  martes: 'tuesday',
  tuesday: 'tuesday',
  miercoles: 'wednesday',
  miércoles: 'wednesday',
  wednesday: 'wednesday',
  jueves: 'thursday',
  thursday: 'thursday',
  viernes: 'friday',
  friday: 'friday',
  sabado: 'saturday',
  sábado: 'saturday',
  saturday: 'saturday',
  domingo: 'sunday',
  sunday: 'sunday',
};

/** Acepta el horario del bot (monday/active/ranges) y el del formulario (lunes/activo/franjas). */
export function toBotSchedule(input: any): Schedule {
  const source = input?.days ?? input?.horarioSemanal ?? input?.horario_semanal ?? {};
  const days: NonNullable<Schedule['days']> = {};
  const assign = (name: unknown, active: boolean, start?: unknown, end?: unknown) => {
    const key = WEEKDAYS[String(name ?? '').trim().toLowerCase()];
    if (!key) return;
    const from = String(start ?? '').slice(0, 5);
    const to = String(end ?? '').slice(0, 5);
    days[key] = { active, ranges: active && from && to ? [{ start: from, end: to }] : [] };
  };
  if (Array.isArray(source)) {
    for (const item of source) {
      assign(item?.dia ?? item?.day, Boolean(item?.abierto ?? item?.activo ?? item?.active ?? item?.open), item?.horaInicio ?? item?.hora_inicio ?? item?.inicio ?? item?.start, item?.horaFin ?? item?.hora_fin ?? item?.fin ?? item?.end);
    }
  } else if (source && typeof source === 'object') {
    for (const [name, config] of Object.entries(source as Record<string, any>)) {
      const ranges = config?.ranges ?? config?.franjas ?? [];
      const first = ranges[0] ?? {};
      assign(name, Boolean(config?.active ?? config?.activo ?? config?.abierto ?? config?.open), first.start ?? first.inicio, first.end ?? first.fin);
    }
  }
  if (Object.keys(days).length === 0) {
    throw new BadRequest('El horario debe incluir los días de la semana');
  }
  return { timezone: String(input?.timezone || 'America/Bogota'), days };
}


const minutes = (time: string): number => {
  const [hours, mins] = String(time || '00:00').split(':').map(Number);
  return (hours || 0) * 60 + (mins || 0);
};

/** Horario de atención del chat (CHAT_SCHEDULE_FILE). Sin archivo, se atiende siempre. */
@Injectable()
export class ChatScheduleService {
  private readonly log = new Logger(ChatScheduleService.name);
  private cache: { mtime: number; schedule: Schedule | null } | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Horario vigente. Sin archivo, se atiende siempre. */
  current(): Schedule {
    return this.read() ?? { timezone: this.config.timezone, days: {} };
  }

  /** Guarda el horario que usa el bot y lo deja en el archivo de configuración. */
  replace(input: unknown): { message: string; schedule: Schedule } {
    const schedule = toBotSchedule(input);
    const file = resolve(process.cwd(), this.config.chat.schedule_file);
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(schedule, null, 2)}\n`);
      this.cache = { mtime: statSync(file).mtimeMs, schedule };
    } catch (error) {
      throw new BadRequest(`No se pudo guardar el horario de chat: ${error.message}`);
    }
    return { message: 'Horario de atención actualizado', schedule };
  }

  isOpen(date = new Date()): boolean {
    const schedule = this.read();
    if (!schedule?.days) return true;
    const timezone = schedule.timezone || this.config.timezone;
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(date)
      .reduce<Record<string, string>>((acc, part) => ({ ...acc, [part.type]: part.value }), {});
    const day = schedule.days[(parts.weekday || '').toLowerCase()];
    if (!day?.active || !day.ranges?.length) return false;
    const now = Number(parts.hour) * 60 + Number(parts.minute);
    return day.ranges.some((range) => now >= minutes(range.start) && now <= minutes(range.end));
  }

  private read(): Schedule | null {
    const file = resolve(process.cwd(), this.config.chat.schedule_file);
    try {
      const mtime = statSync(file).mtimeMs;
      if (this.cache?.mtime === mtime) return this.cache.schedule;
      const schedule = JSON.parse(readFileSync(file, 'utf-8')) as Schedule;
      this.cache = { mtime, schedule };
      return schedule;
    } catch (error) {
      if (this.cache === null) this.log.warn(`Sin horario de chat (${file}): se atiende siempre`);
      this.cache = { mtime: -1, schedule: null };
      return null;
    }
  }
}

