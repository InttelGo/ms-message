import ExcelJS from 'exceljs';
import { BadRequest } from '../common/exceptions';

export type ImportType = 'client' | 'service';

export interface ImportRow {
  /** Fila del Excel (la 1 es la primera). */
  row: number;
  /** null: la celda está vacía o no es un id. */
  id: number | null;
  /** Lo que trae la celda cuando no es un id válido. */
  value: string | null;
  name: string | null;
}

export const MAX_IMPORT_FILE = 10 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 20000;

/** Encabezados que dicen de qué es el id. */
const OWN_HEADERS: Record<ImportType, string[]> = {
  client: ['ID CLIENTE', 'CLIENT ID', 'CLIENTE ID'],
  service: ['ID SERVICIO', 'SERVICE ID', 'SERVICIO ID'],
};
const LABEL: Record<ImportType, { column: string; sheet: string; plural: string }> = {
  client: { column: 'ID CLIENTE', sheet: 'CLIENTES', plural: 'clientes' },
  service: { column: 'ID SERVICIO', sheet: 'SERVICIOS', plural: 'servicios' },
};
/** Nombre por defecto de una hoja hecha a mano: ahí una columna "ID" es de lo que el usuario eligió importar. */
const GENERIC_SHEET = /^(HOJA|SHEET)\s?\d*$/;

const normalize = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

const cellText = (value: ExcelJS.CellValue): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((part) => part.text).join('').trim();
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('text' in value) return String(value.text).trim();
    return '';
  }
  return String(value).trim();
};

/**
 * Lee los ids de un Excel: los que descarga la App (Clientes, Servicios, respuestas de un formulario) o uno propio.
 * La columna "ID" a secas solo se acepta si la hoja es de lo mismo que se importa: en el Excel de Tareas, por ejemplo,
 * "ID" es el de la tarea y tomarlo como cliente le escribiría a otra persona.
 */
export async function readImport(buffer: Buffer, type: ImportType): Promise<ImportRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new BadRequest('No se pudo leer el archivo: debe ser un Excel .xlsx');
  }
  const sheet = workbook.worksheets.find((item) => item.actualRowCount > 0);
  if (!sheet) throw new BadRequest('El Excel está vacío');

  const label = LABEL[type];
  const headers = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, column) => {
    const key = normalize(cellText(cell.value));
    if (key && !headers.has(key)) headers.set(key, column);
  });
  let idColumn = OWN_HEADERS[type].map((header) => headers.get(header)).find(Boolean);
  if (!idColumn && headers.has('ID')) {
    const name = normalize(sheet.name);
    if (name !== label.sheet && !GENERIC_SHEET.test(name)) {
      throw new BadRequest(`La columna ID de la hoja "${sheet.name}" no es de ${label.plural}. Usa un Excel con la columna ${label.column}`);
    }
    idColumn = headers.get('ID');
  }
  if (!idColumn) throw new BadRequest(`El Excel no tiene la columna ${label.column} en la primera fila`);

  const nameColumns = [['NOMBRES', 'APELLIDOS'], ['NOMBRE COMPLETO'], ['CLIENTE'], ['NOMBRE'], ['NOMBRE PARTICIPANTE']]
    .map((group) => group.map((header) => headers.get(header)).filter((column): column is number => Boolean(column)))
    .filter((group) => group.length > 0);

  const rows: ImportRow[] = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const raw = cellText(row.getCell(idColumn!).value);
    const name = nameColumns.map((group) => group.map((column) => cellText(row.getCell(column).value)).filter(Boolean).join(' ')).find(Boolean) ?? null;
    if (!raw && !name) return;
    const id = /^\d+(\.0+)?$/.test(raw) ? Number(raw) : NaN;
    const valid = Number.isSafeInteger(id) && id > 0;
    rows.push({ row: number, id: valid ? id : null, value: valid ? null : raw || null, name });
  });
  if (rows.length === 0) throw new BadRequest('El Excel no tiene filas con datos');
  if (rows.length > MAX_IMPORT_ROWS) throw new BadRequest(`El Excel supera ${MAX_IMPORT_ROWS} filas`);
  return rows;
}
