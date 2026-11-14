import { Inject, Injectable, Logger } from '@nestjs/common';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_CONFIG, AppConfig } from '../config/env';

interface Range {
  start: string;
  end: string;
}
interface Schedule {
  timezone?: string;
  days?: Record<string, { active?: boolean; ranges?: Range[] }>;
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

