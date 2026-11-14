import { TYPING_TTL_MS, TypingRegistry } from './typing.registry';

describe('TypingRegistry', () => {
  it('lista a quien escribe hasta que vence o deja de escribir', () => {
    const registry = new TypingRegistry();
    const user = { id: 7, name: 'Laura' };
    expect(registry.set('c1', user, true, 1000)).toBe(true);
    expect(registry.set('c1', user, true, 2000)).toBe(false);
    expect(registry.list('c1', 2500)).toEqual([user]);
    expect(registry.list('c1', 2000 + TYPING_TTL_MS + 1)).toEqual([]);
    registry.set('c1', user, true, 1000);
    expect(registry.set('c1', user, false, 1100)).toBe(true);
    expect(registry.list('c1', 1200)).toEqual([]);
  });

  it('avisa los vencidos y olvida al usuario al desconectarse', () => {
    const registry = new TypingRegistry();
    registry.set('c1', { id: 1, name: 'A' }, true, 0);
    registry.set('c2', { id: 1, name: 'A' }, true, 0);
    expect(registry.sweep(TYPING_TTL_MS + 1).map((item) => item.conversation_id)).toEqual(['c1', 'c2']);
    registry.set('c3', { id: 2, name: 'B' }, true, 0);
    expect(registry.forget(2)).toEqual(['c3']);
  });
});
