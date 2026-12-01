import { Inject, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BadRequest } from '../common/exceptions';
import { APP_CONFIG, AppConfig } from '../config/env';

export interface Invoice {
  invoice_number: string;
  name: string;
  email: string;
  phone: string | null;
  document_type: string;
  identification: string;
  amount: unknown;
}

const HEADERS = {
  invoice_number: 'NO_FACTURA',
  name: 'NOMBRE_CLIENTE',
  email: 'CORREO_ELECTRONICO',
  phone: 'TELEFONO',
  document_type: 'TIPO_DOC',
  identification: 'DOCUMENTO',
  amount: 'VALOR_PAGO',
};

const onlyDigits = (value: unknown): string => String(value ?? '').replace(/\D/g, '');

const cellText = (value: ExcelJS.CellValue): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object' && 'result' in (value as any)) return String((value as any).result ?? '');
  if (typeof value === 'object' && 'text' in (value as any)) return String((value as any).text ?? '');
  if (typeof value === 'object' && 'richText' in (value as any)) return (value as any).richText.map((part: any) => part.text).join('');
  return String(value);
};

/** Facturas pendientes de ComboPay: el último .xlsx de COMBOPAY_DIRECTORY, indexado por cédula. */
@Injectable()
export class ComboPayService {
  private cache: { file: string; mtime: number; index: Map<string, Invoice[]> } | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async byIdentification(identification: string): Promise<{ identification: string; invoices: Invoice[] } | null> {
    const key = onlyDigits(identification);
    if (!key) return null;
    const index = await this.index();
    const invoices = index.get(key);
    return invoices?.length ? { identification: key, invoices } : null;
  }

  /** Link de pago de cada factura: COMBOPAY_BASE_URL/NO_FACTURA (sin base, `url` queda en null). */
  paymentLinks(invoices: Invoice[]): { invoice_number: string; url: string | null }[] {
    const base = this.config.chat.combopay_base_url;
    return invoices.map((invoice) => ({
      invoice_number: invoice.invoice_number,
      url: base ? `${base}/${encodeURIComponent(invoice.invoice_number)}` : null,
    }));
  }

  /** Reemplaza el listado de facturas. El bot usa el .xlsx más reciente del directorio. */
  async store(file: Express.Multer.File | undefined): Promise<{ message: string; file: string }> {
    if (!file?.buffer?.length) throw new BadRequest('Selecciona un archivo Excel');
    const name = (file.originalname || '').toLowerCase();
    if (!name.endsWith('.xlsx')) throw new BadRequest('El archivo debe ser .xlsx');
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(file.buffer as unknown as ExcelJS.Buffer);
    } catch {
      throw new BadRequest('No se pudo leer el Excel');
    }
    const sheet = workbook.worksheets[0];
    const headers = new Set<string>();
    sheet?.getRow(1).eachCell((cell) => headers.add(cellText(cell.value).trim().toUpperCase()));
    if (!headers.has(HEADERS.identification) || !headers.has(HEADERS.invoice_number)) {
      throw new BadRequest(`El Excel debe tener las columnas ${HEADERS.identification} y ${HEADERS.invoice_number}`);
    }
    const directory = resolve(process.cwd(), this.config.chat.combopay_directory);
    const stored = `combopay-${Date.now()}.xlsx`;
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, stored), file.buffer);
    this.cache = null;
    return { message: 'Archivo de ComboPay actualizado', file: stored };
  }

  private async index(): Promise<Map<string, Invoice[]>> {
    const directory = resolve(process.cwd(), this.config.chat.combopay_directory);
    const files = (await readdir(directory)).filter((name) => name.toLowerCase().endsWith('.xlsx'));
    if (files.length === 0) throw new Error(`No hay archivos .xlsx en ${directory}`);
    let latest = { file: '', mtime: 0 };
    for (const name of files) {
      const file = join(directory, name);
      const { mtimeMs } = await stat(file);
      if (mtimeMs > latest.mtime) latest = { file, mtime: mtimeMs };
    }
    if (this.cache && this.cache.file === latest.file && this.cache.mtime === latest.mtime) return this.cache.index;

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(latest.file);
    const sheet = workbook.worksheets[0];
    const columns = new Map<string, number>();
    sheet.getRow(1).eachCell((cell, column) => columns.set(cellText(cell.value).trim().toUpperCase(), column));
    const col = (header: string) => columns.get(header);
    if (!col(HEADERS.identification) || !col(HEADERS.invoice_number)) {
      throw new Error(`El archivo ComboPay debe tener las columnas ${HEADERS.identification} y ${HEADERS.invoice_number}`);
    }
    const index = new Map<string, Invoice[]>();
    sheet.eachRow((row, number) => {
      if (number === 1) return;
      const read = (header: string) => (col(header) ? cellText(row.getCell(col(header)!).value).trim() : '');
      const identification = onlyDigits(read(HEADERS.identification));
      const invoiceNumber = read(HEADERS.invoice_number);
      if (!identification || !invoiceNumber) return;
      const invoice: Invoice = {
        invoice_number: invoiceNumber,
        name: read(HEADERS.name),
        email: read(HEADERS.email),
        phone: read(HEADERS.phone) || null,
        document_type: read(HEADERS.document_type),
        identification,
        amount: col(HEADERS.amount) ? row.getCell(col(HEADERS.amount)!).value : null,
      };
      index.set(identification, [...(index.get(identification) ?? []), invoice]);
    });
    this.cache = { ...latest, index };
    return index;
  }
}
