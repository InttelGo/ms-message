import { ObjectId } from 'mongodb';
import { FORMS } from '../database/forms.seed';
import { answerRating, averageOverFive, formAverage, formMetrics, isEmptyComment, scaleOf, wordRoot } from './form-metrics';

const survey = FORMS[0];
const response = (day: string, answers: Record<string, unknown>) => ({
  _id: new ObjectId(),
  answers,
  answered_at: new Date(`${day}T15:00:00Z`),
  target_type: 'installation' as const,
  target_id: 77,
  target_label: 'Ana Pérez',
});

describe('Métricas de formularios de WhatsApp', () => {
  it('promedia las calificaciones por pregunta y en general', () => {
    const metrics = formMetrics(survey, [
      response('2026-12-20', { instalacion: '5', asesoramiento: '4' }),
      response('2026-12-22', { instalacion: '2', asesoramiento: '1' }),
    ]);
    expect(metrics).toMatchObject({ answered: 2, scale: { min: 1, max: 5 }, average: 3, satisfied: 0.5, low_responses: 1 });
    expect(metrics.fields.find((field) => field.key === 'instalacion')).toMatchObject({ kind: 'scale', answered: 2, average: 3.5, max: 5 });
    expect(metrics.fields.find((field) => field.key === 'contrato')).toMatchObject({ answered: 0, average: null });
    // El día sin respuestas también va en la evolución.
    expect(metrics.series).toEqual({
      interval: 'day',
      points: [
        { date: '2026-12-20', answered: 1, average: 4.5 },
        { date: '2026-12-21', answered: 0, average: null },
        { date: '2026-12-22', answered: 1, average: 1.5 },
      ],
    });
  });

  it('el promedio de la tabla es el mismo del reporte', () => {
    const rows = [response('2026-12-20', { instalacion: '5', asesoramiento: '4' }), response('2026-12-22', { instalacion: '2' })];
    expect(formAverage(survey, rows)).toEqual({ scale: { min: 1, max: 5 }, average: formMetrics(survey, rows).average });
    expect(formAverage(survey, [])).toEqual({ scale: { min: 1, max: 5 }, average: null });
    expect(formAverage({ fields: [] }, rows)).toEqual({ scale: null, average: null });
  });

  it('agrupa por semana y por mes cuando el rango es largo', () => {
    const weeks = formMetrics(survey, [response('2026-10-01', {}), response('2026-12-22', {})]).series;
    expect(weeks.interval).toBe('week');
    expect(weeks.points[0].date).toBe('2026-09-28');
    expect(weeks.points[weeks.points.length - 1]).toMatchObject({ date: '2026-12-21', answered: 1 });
    const months = formMetrics(survey, [response('2026-01-31', {}), response('2026-12-22', {})]).series;
    expect(months.interval).toBe('month');
    expect(months.points).toHaveLength(12);
  });

  it('generaliza las palabras de las observaciones y las agrupa en temas', () => {
    const { comments } = formMetrics(survey, [
      response('2026-12-20', { instalacion: '5', sugerencias: 'El técnico muy amable, excelente técnico' }),
      response('2026-12-21', { instalacion: '3', sugerencias: 'Los técnicos llegaron tarde' }),
      response('2026-12-22', { instalacion: '1', sugerencias: 'El internet está lento' }),
      response('2026-12-22', { sugerencias: 'Ninguna, gracias' }),
      response('2026-12-22', { sugerencias: 'Pongan más canales' }),
      response('2026-12-22', {}),
    ]);
    expect(comments).toMatchObject({ total: 4, empty: 1 });
    // Una vez por respuesta aunque la repita; singular y plural juntos.
    expect(comments.words[0]).toMatchObject({ label: 'técnico', count: 2, variants: ['técnico', 'técnicos'] });
    const topics = Object.fromEntries(comments.topics.map((topic) => [topic.key, topic]));
    expect(topics.technicians).toMatchObject({ count: 2, average: 4 });
    expect(topics.speed).toMatchObject({ count: 1, average: 1 });
    expect(topics.time.count).toBe(1);
    expect(comments.topics[comments.topics.length - 1]).toMatchObject({ key: 'other', count: 1, average: null });
    expect(comments.items[comments.items.length - 1]).toMatchObject({ target_label: 'Ana Pérez', topics: expect.arrayContaining(['service', 'technicians', 'praise']) });
  });

  it('cuenta las opciones que no son calificación, también las de selección múltiple', () => {
    const fields = [
      { key: 'medio', label: 'Medio', type: 'checkbox' as const, required: false, options: [{ id: 'fb', title: 'Facebook' }, { id: 'ig', title: 'Instagram' }] },
      { key: 'edad', label: 'Edad', type: 'number' as const, required: false },
    ];
    const metrics = formMetrics({ fields }, [response('2026-12-20', { medio: ['fb', 'ig'], edad: '30' }), response('2026-12-20', { medio: ['fb'], edad: 40 })]);
    expect(metrics).toMatchObject({ scale: null, average: null, satisfied: null, low_responses: 0 });
    expect(metrics.fields[0]).toMatchObject({ kind: 'options', answered: 2, options: [{ title: 'Facebook', count: 2 }, { title: 'Instagram', count: 1 }] });
    expect(metrics.fields[1]).toMatchObject({ kind: 'number', average: 35, min: 30, max: 40 });
  });

  it('no confunde horarios con una escala', () => {
    const field = (titles: string[]) => ({ key: 'x', label: 'x', type: 'radio' as const, required: true, options: titles.map((title, i) => ({ id: String(i), title })) });
    expect(scaleOf(field(['8 - 10 a. m.', '10 - 12 m.', '2 - 4 p. m.']))).toBeNull();
    expect(scaleOf(field(['1', '2', '3']))?.get('0')).toBe(1);
    expect(scaleOf(field(['5 - Excelente', '4', '3', '2', '1 - Malo']))?.get('0')).toBe(5);
  });

  it('reconoce los comentarios sin contenido y las variantes de una palabra', () => {
    for (const text of ['No', 'ninguna.', 'N/A', 'Ninguna sugerencia', 'no tengo sugerencias', 'Ninguna por el momento', '👍', '...']) expect([text, isEmptyComment(text)]).toEqual([text, true]);
    for (const text of ['No funciona', 'Nada que decir, excelente', 'Todo bien']) expect([text, isEmptyComment(text)]).toEqual([text, false]);
    expect(new Set(['instalacion', 'instalaciones'].map(wordRoot)).size).toBe(1);
    expect(new Set(['rapido', 'rapida', 'rapidos'].map(wordRoot)).size).toBe(1);
  });

  it('califica una sola respuesta y la lleva a escala de 5', () => {
    const scale = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => ({ id: `n${from + index}`, title: `${from + index} - x` }));
    const rated = { fields: [
      { key: 'a', label: 'Instalación', type: 'radio', required: true, options: scale(1, 5) },
      { key: 'b', label: 'Recomendación', type: 'radio', required: true, options: scale(1, 10) },
      { key: 'c', label: 'Sugerencias', type: 'textarea', required: false },
    ] } as any;
    const rating = answerRating(rated, { a: 'n4', b: 'n10', c: 'Muy amable el técnico' });
    expect(rating).toEqual({
      scores: [{ label: 'Instalación', score: 4, min: 1, max: 5 }, { label: 'Recomendación', score: 10, min: 1, max: 10 }],
      comment: 'Muy amable el técnico',
    });
    expect(averageOverFive(rating.scores)).toBe(4.5);
    expect(answerRating(rated, { c: 'ninguna' })).toEqual({ scores: [], comment: null });
    expect(averageOverFive([])).toBeNull();
  });
});
