import { phoneVariants, toWaId, firstMobile } from './phone';

describe('teléfonos', () => {
  it('genera las variantes con y sin indicativo', () => {
    expect(phoneVariants('573001112233', '57')).toEqual(['573001112233', '+573001112233', '3001112233']);
    expect(phoneVariants('', '57')).toEqual([]);
  });

  it('pasa números locales a wa_id', () => {
    expect(toWaId('300 111 2233', '57')).toBe('573001112233');
    expect(toWaId('+57 300-111-2233', '57')).toBe('573001112233');
    expect(toWaId('123', '57')).toBeNull();
  });
});

describe('firstMobile', () => {
  it('toma el primer celular y no los fijos', () => {
    expect(firstMobile('3001112233-3105556677')).toBe('3001112233');
    expect(firstMobile('6012345678, +57 311 222 3344')).toBe('3112223344');
    expect(firstMobile('573112223344')).toBe('3112223344');
    expect(firstMobile('6012345678')).toBeNull();
    expect(firstMobile(null)).toBeNull();
  });
});
