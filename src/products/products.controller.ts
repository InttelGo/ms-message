import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ActorId } from '../common/actor';
import { PageQuery } from '../common/pagination';
import { SearchBody } from '../common/search';
import { CreateProductDto, MetaNumbersQuery, RegisterProductDto, RequestCodeDto, UpdateProductDto, VerifyCodeDto } from './product.dto';
import { ProductsService } from './products.service';

/** Productos: los números de WhatsApp de la empresa (ventas, soporte…) y su conexión con Meta. */
@Controller('api/v1/message/products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(@Query() query: PageQuery) {
    return this.products.list(query);
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.products.list(query, body.filters);
  }

  /** Productos activos para los tabs del chat. */
  @Get('select')
  select() {
    return this.products.select();
  }

  /** Productos activos con `unread_chats` (conversaciones con mensajes sin leer). */
  @Get('unread')
  unread() {
    return this.products.withUnread();
  }

  /** Números de la cuenta de WhatsApp Business en Meta, para elegir al crear un producto. */
  @Get('meta/phone-numbers')
  metaNumbers(@Query() query: MetaNumbersQuery) {
    return this.products.metaNumbers(query.waba_id);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.products.get(id);
  }

  @Post()
  create(@Body() body: CreateProductDto, @ActorId() actorId: number) {
    return this.products.create(body, actorId);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateProductDto, @ActorId() actorId: number) {
    return this.products.update(id, body, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.products.remove(id, actorId);
  }

  // ─── Conexión con Meta ────────────────────────────────────────────────────

  /** Trae de Meta el teléfono, el nombre verificado, la calidad y el estado del número. */
  @Post(':id/sync')
  @HttpCode(200)
  sync(@Param('id') id: string, @ActorId() actorId: number) {
    return this.products.sync(id, actorId);
  }

  /** Pide el código de verificación del número (SMS o llamada). */
  @Post(':id/request-code')
  @HttpCode(200)
  requestCode(@Param('id') id: string, @Body() body: RequestCodeDto, @ActorId() actorId: number) {
    return this.products.requestCode(id, body, actorId);
  }

  @Post(':id/verify-code')
  @HttpCode(200)
  verifyCode(@Param('id') id: string, @Body() body: VerifyCodeDto, @ActorId() actorId: number) {
    return this.products.verifyCode(id, body.code, actorId);
  }

  /** Registra el número en la Cloud API para que pueda enviar y recibir mensajes. */
  @Post(':id/register')
  @HttpCode(200)
  register(@Param('id') id: string, @Body() body: RegisterProductDto, @ActorId() actorId: number) {
    return this.products.register(id, body.pin, actorId);
  }

  @Post(':id/deregister')
  @HttpCode(200)
  deregister(@Param('id') id: string, @ActorId() actorId: number) {
    return this.products.deregister(id, actorId);
  }

  /** Suscribe la app a los webhooks de la cuenta del número (mensajes y estados de entrega). */
  @Post(':id/subscribe')
  @HttpCode(200)
  subscribe(@Param('id') id: string, @ActorId() actorId: number) {
    return this.products.subscribe(id, actorId);
  }
}
