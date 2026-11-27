import { Body, Controller, Get, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ChatScheduleService } from './chat-schedule.service';
import { ComboPayService } from './combopay.service';

const MAX_EXCEL = 10 * 1024 * 1024;

/** Configuración que consume el bot: horario de atención y el Excel de ComboPay. */
@Controller('api/v1/message/chat')
export class ChatConfigController {
  constructor(
    private readonly schedule: ChatScheduleService,
    private readonly combopay: ComboPayService,
  ) {}

  @Get('schedule')
  getSchedule() {
    return this.schedule.current();
  }

  @Put('schedule')
  saveSchedule(@Body() body: Record<string, unknown>) {
    return this.schedule.replace(body);
  }

  @Post('combopay')
  @UseInterceptors(FileInterceptor('archive', { limits: { fileSize: MAX_EXCEL } }))
  uploadComboPay(@UploadedFile() file: Express.Multer.File | undefined) {
    return this.combopay.store(file);
  }
}
