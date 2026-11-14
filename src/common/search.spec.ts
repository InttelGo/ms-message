import { ObjectId } from 'mongodb';
import { buildFilter, Columns } from './search';

const COLUMNS: Columns = {
  id: { type: 'object_id' },
  name: { type: 'string' },
  position: { type: 'number' },
  create_at: { type: 'date' },
  active: { type: 'bool' },
};

describe('buildFilter', () => {
  it('usa contains por defecto en texto y escapa la expresión', () => {
    expect(buildFilter([{ column: 'name', value: 'a.b' }], COLUMNS)).toEqual({ name: { $regex: 'a\\.b', $options: 'i' } });
  });

  it('une con AND por defecto y con OR cuando lo pide el filtro', () => {
    const filter = buildFilter(
      [
        { column: 'position', operator: 'greaterThan', value: '2' },
        { column: 'active', operator: 'equals', value: 'true', logic: 'OR' },
        { logic: 'AND', filters: [{ column: 'name', operator: 'startsWith', value: 'x' }] },
      ],
      COLUMNS,
    );
    expect(filter).toEqual({
      $and: [{ $or: [{ position: { $gt: 2 } }, { active: true }] }, { name: { $regex: '^x', $options: 'i' } }],
    });
  });

  it('compara solo el día cuando la fecha viene sin hora (Bogotá)', () => {
    expect(buildFilter([{ column: 'create_at', operator: 'equals', value: '2026-11-10' }], COLUMNS)).toEqual({
      create_at: { $gte: new Date('2026-11-10T05:00:00.000Z'), $lt: new Date('2026-11-11T05:00:00.000Z') },
    });
  });

  it('convierte ids y listas', () => {
    const id = new ObjectId();
    expect(buildFilter([{ column: 'id', operator: 'in', value: [id.toHexString()] }], COLUMNS)).toEqual({ _id: { $in: [id] } });
  });

  it('rechaza columnas y operadores desconocidos', () => {
    expect(() => buildFilter([{ column: 'password', value: 'x' }], COLUMNS)).toThrow('Columna no permitida: password');
    expect(() => buildFilter([{ column: 'name', operator: 'regex', value: 'x' }], COLUMNS)).toThrow('Operador no permitido: regex');
  });
});
