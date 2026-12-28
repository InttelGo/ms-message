import { normalizeText } from '../common/text';
import type { FormField, WhatsappFormDoc, WhatsappFormResponseDoc } from '../database/documents';
import { normalizeOptions } from './flow-json';

/** Lo que se lee de cada respuesta para el reporte. */
export type MetricsResponse = Pick<
  WhatsappFormResponseDoc,
  '_id' | 'answers' | 'answered_at' | 'target_type' | 'target_id' | 'target_label'
>;

export interface OptionCount {
  id: string;
  title: string;
  count: number;
  /** Valor en la escala; null si la opción no es una calificación. */
  score: number | null;
}

export interface FieldMetrics {
  key: string;
  label: string;
  question: string | null;
  /** scale: calificación con promedio · options: conteo por opción · number: promedio, mínimo y máximo. */
  kind: 'scale' | 'options' | 'number';
  answered: number;
  average: number | null;
  min: number | null;
  max: number | null;
  options: OptionCount[];
}

export interface CommentMetrics {
  /** Respuestas con algo escrito, sin contar los "ninguna", "no", "n/a"… */
  total: number;
  /** Los que escribieron algo sin contenido ("ninguna", "n/a"). */
  empty: number;
  topics: { key: string; label: string; count: number; average: number | null }[];
  words: { key: string; label: string; count: number; variants: string[] }[];
  items: {
    id: string;
    text: string;
    answered_at: Date | null;
    average: number | null;
    target_type: string;
    target_id: number | null;
    target_label: string | null;
    topics: string[];
    words: string[];
  }[];
}

export interface FormMetrics {
  answered: number;
  /** Escala del promedio general (la más usada en el formulario); null si no hay preguntas de calificación. */
  scale: { min: number; max: number } | null;
  average: number | null;
  /** Calificaciones altas (cuarto superior de la escala: 4 y 5 de 5) sobre el total, de 0 a 1. */
  satisfied: number | null;
  /** Respuestas cuyo promedio queda por debajo de la mitad de la escala (3 de 5). */
  low_responses: number;
  fields: FieldMetrics[];
  series: { interval: 'day' | 'week' | 'month'; points: { date: string; answered: number; average: number | null }[] };
  comments: CommentMetrics;
}

/** Cuántas palabras y comentarios se devuelven; los conteos sí se hacen sobre todas las respuestas. */
const MAX_WORDS = 20;
const MAX_COMMENTS = 300;
const DAY = 24 * 60 * 60 * 1000;

/** Palabras que no dicen de qué habla el cliente. */
const STOPWORDS = new Set(
  (
    'a al algo algun alguna algunas alguno algunos ante antes aqui asi aun aunque bien cada como con cosa cosas cual cuales cualquier cuando cuanto de del desde ' +
    'donde dos durante e el ella ellas ellos en entre era eran eres es esa esas ese eso esos esta estaba estaban estado estamos estan estar este esto estos estoy ' +
    'fue fueron fui gran ha haber habia hace hacer hacia hagan han has hasta hay haya he hecho hemos hicieron hizo hola igual incluso ir la las le les lo los luego ' +
    'mas me mi mis mismo mucha muchas mucho muchos muy nada ni ningun ninguna ninguno no nos nosotros nuestra nuestro o os otra otras otro otros para pero poco ' +
    'poder podria podrian porque por pues puede pueden que quien quiero sea sean seria ser si sido siempre sin sino sobre solo son soy su sus tal tambien tan tanto ' +
    'te tener tengan tengo ti tiene tienen toda todas todavia todo todos tu tus un una unas uno unos usted ustedes va van vez y ya yo q k d x xq pq favor ' +
    'sugerencia sugerencias sugiero gustaria inttelgo inttel go empresa'
  ).split(' '),
);

/** Comentarios que solo dicen que no hay comentario. */
const EMPTY_COMMENT =
  /^(no|nop|na|n a|nada|ningun[oa]?|no aplica|nada mas|(no )?(tengo )?(ningun[oa]? |sin )?(sugerencias?|comentarios?|observaci(on|ones)|recomendaci(on|ones)))( (por (el )?(momento|ahora)|gracias|muchas gracias|hasta (el momento|ahora)))*$/;

/** Temas en que se agrupan los comentarios. Se buscan sobre el texto en minúsculas y sin tildes. */
const TOPICS: { key: string; label: string; pattern: RegExp }[] = [
  { key: 'speed', label: 'Velocidad del internet', pattern: /\b(lent\w*|velocidad\w*|megas?|internet (muy |mas |super )*rapido)\b/ },
  { key: 'outages', label: 'Fallas y cortes', pattern: /\b(fall(a|as|o|os|ando|an)|se (cae|va)|caid\w*|cort(e|es|a|an)|intermiten\w*|inestab\w*|sin (servicio|internet|senal)|no (funciona|sirve))\b/ },
  { key: 'wifi', label: 'WiFi, señal y equipos', pattern: /\b(wi ?fi|senal|cobertura|alcance|modems?|routers?|repetidor\w*)\b/ },
  { key: 'service', label: 'Atención y amabilidad', pattern: /\b(atencion|atent\w*|amab\w*|trato|groser\w*|respetuos\w*|cordial\w*|educad\w*|asesor(a|as|es)?)\b/ },
  { key: 'technicians', label: 'Técnicos', pattern: /\b(tecnicos?|tecnicas?|instalador(es)?|muchachos?|joven(es)?)\b/ },
  { key: 'time', label: 'Tiempos y puntualidad', pattern: /\b(demor\w*|tard(e|o|an|aron|anza)|puntual\w*|impuntual\w*|esper(a|ar|ando|e)|horarios?|a tiempo|agilidad|agiles|agil|rapidez|incumpl\w*)\b/ },
  { key: 'price', label: 'Precio, pagos y promociones', pattern: /\b(precios?|car[oa]s?|barat\w*|economic\w*|pag(o|os|ar)|factur\w*|tarifas?|descuentos?|promoci(on|ones)|cobr\w*|costos?)\b/ },
  { key: 'installation', label: 'Instalación y cableado', pattern: /\b(instalaci(on|ones)|cable(s|ado)?|perfor\w*|huecos?|canaletas?)\b/ },
  { key: 'information', label: 'Información y contrato', pattern: /\b(informa(cion|r|ron|do)|contratos?|expli\w*|claridad|comunica(cion|rse|r)|llamadas?)\b/ },
  { key: 'praise', label: 'Felicitaciones', pattern: /\b(excelentes?|felicit\w*|felicidades|perfect\w*|satisfech\w*|content[oa]s?|(muy|todo|super) bien|buen (servicio|trabajo)|sigan asi)\b/ },
];

const round = (value: number): number => Math.round(value * 100) / 100;
const mean = (values: number[]): number | null => (values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null);

/** Calificación de cada opción ("1 - Muy malo" → 1), o null si el campo no es una escala. */
export function scaleOf(field: FormField): Map<string, number> | null {
  if (!['radio', 'dropdown'].includes(field.type)) return null;
  const options = field.options ?? [];
  if (options.length < 3 || options.length > 11) return null;
  const scores = options.map((option) => {
    const found = /^\s*(\d{1,2})(?=\s*(?:$|[-–—.:)=]))/.exec(option.title);
    return found ? Number(found[1]) : NaN;
  });
  if (scores.some(Number.isNaN)) return null;
  // Números seguidos: así una lista como "8 - 10 a. m., 2 - 4 p. m." no se toma como calificación.
  const sorted = [...scores].sort((a, b) => a - b);
  if (sorted[0] > 1 || sorted.some((score, index) => index > 0 && score !== sorted[index - 1] + 1)) return null;
  return new Map(options.map((option, index) => [option.id, scores[index]]));
}

/** Raíz sencilla de una palabra ya sin tildes: junta plurales y género (técnicos/técnico, buena/buenos/buen). */
export function wordRoot(word: string): string {
  if (/^buen(a|o|as|os)?$/.test(word)) return 'buen';
  if (/^mal(a|o|as|os)?$/.test(word)) return 'mal';
  let root = word;
  if (root.length > 4 && root.endsWith('s')) root = root.slice(0, -1);
  if (root.length > 4 && /[aeo]$/.test(root)) root = root.slice(0, -1);
  return root;
}

const plain = (text: string): string => normalizeText(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const isEmptyComment = (text: string): boolean => {
  const value = plain(text);
  return !/\p{L}/u.test(value) || EMPTY_COMMENT.test(value);
};

/** Día en Colombia (UTC-5), AAAA-MM-DD. */
const bogotaDay = (date: Date): string => new Date(date.getTime() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);

const bucketOf = (day: string, interval: 'day' | 'week' | 'month'): string => {
  if (interval === 'day') return day;
  if (interval === 'month') return `${day.slice(0, 7)}-01`;
  const date = new Date(`${day}T00:00:00Z`);
  return new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
};

const nextBucket = (bucket: string, interval: 'day' | 'week' | 'month'): string => {
  const date = new Date(`${bucket}T00:00:00Z`);
  if (interval === 'month') date.setUTCMonth(date.getUTCMonth() + 1);
  else date.setUTCDate(date.getUTCDate() + (interval === 'week' ? 7 : 1));
  return date.toISOString().slice(0, 10);
};

/** Escala del formulario y las calificaciones que dio cada respuesta en ella. */
function scorerOf(fields: FormField[]): { scale: FormMetrics['scale']; scoresOf: (response: Pick<MetricsResponse, 'answers'>) => number[] } {
  const scales = new Map(fields.map((field) => [field.key, scaleOf(field)]));
  // El promedio general solo junta preguntas de la misma escala: un 5 de 5 no se promedia con un 5 de 10.
  const ranges = [...scales.values()].filter(Boolean).map((scores) => {
    const values = [...scores!.values()];
    return `${Math.min(...values)}:${Math.max(...values)}`;
  });
  const common = [...new Set(ranges)].sort((a, b) => ranges.filter((r) => r === b).length - ranges.filter((r) => r === a).length)[0];
  const scale = common ? { min: Number(common.split(':')[0]), max: Number(common.split(':')[1]) } : null;
  const scored = scale
    ? [...scales.entries()].filter(([, scores]) => scores && Math.min(...scores.values()) === scale.min && Math.max(...scores.values()) === scale.max)
    : [];
  const scoresOf = (response: Pick<MetricsResponse, 'answers'>): number[] =>
    scored.flatMap(([key, scores]) => {
      const score = scores!.get(String(response.answers?.[key] ?? ''));
      return score === undefined ? [] : [score];
    });
  return { scale, scoresOf };
}

/** Promedio general de un formulario, el mismo del reporte; null en `scale` si no tiene preguntas de calificación. */
export function formAverage(form: Pick<WhatsappFormDoc, 'fields'>, responses: Pick<MetricsResponse, 'answers'>[]): Pick<FormMetrics, 'scale' | 'average'> {
  const { scale, scoresOf } = scorerOf(form.fields.map(normalizeOptions));
  return { scale, average: mean(responses.flatMap(scoresOf)) };
}

export interface AnswerRating {
  /** Lo que respondió en cada pregunta de calificación. */
  scores: { label: string; score: number; min: number; max: number }[];
  /** Texto libre con contenido; null si no escribió nada. */
  comment: string | null;
}

/** Calificación de una sola respuesta, pregunta por pregunta. */
export function answerRating(form: Pick<WhatsappFormDoc, 'fields'>, answers: MetricsResponse['answers']): AnswerRating {
  const fields = form.fields.map(normalizeOptions);
  const scores = fields.flatMap((field) => {
    const scale = scaleOf(field);
    const score = scale?.get(String(answers?.[field.key] ?? ''));
    if (!scale || score === undefined) return [];
    return [{ label: field.label, score, min: Math.min(...scale.values()), max: Math.max(...scale.values()) }];
  });
  const comments = fields
    .filter((field) => field.type === 'textarea')
    .map((field) => String(answers?.[field.key] ?? '').trim())
    .filter((text) => text && !isEmptyComment(text));
  return { scores, comment: comments.join('\n') || null };
}

/** Promedio sobre 5: un formulario con otra escala (de 1 a 10) se lleva a la misma para poder compararlo. */
export function averageOverFive(scores: AnswerRating['scores']): number | null {
  return mean(scores.map(({ score, min, max }) => 1 + ((score - min) / (max - min)) * 4));
}

/** Reporte de un formulario: promedios por pregunta, evolución y de qué hablan los comentarios. */
export function formMetrics(form: Pick<WhatsappFormDoc, 'fields'>, responses: MetricsResponse[]): FormMetrics {
  const fields = form.fields.map(normalizeOptions);
  const scales = new Map(fields.map((field) => [field.key, scaleOf(field)]));

  const fieldMetrics = fields.flatMap((field) => {
    const metrics = metricsOfField(field, scales.get(field.key) ?? null, responses);
    return metrics ? [metrics] : [];
  });

  const { scale, scoresOf } = scorerOf(fields);
  const rows = responses.map((response) => ({ response, scores: scoresOf(response) }));
  const all = rows.flatMap((row) => row.scores);
  const position = (score: number) => (scale && scale.max > scale.min ? (score - scale.min) / (scale.max - scale.min) : 0);

  return {
    answered: responses.length,
    scale,
    average: mean(all),
    satisfied: all.length ? all.filter((score) => position(score) >= 0.75).length / all.length : null,
    low_responses: rows.filter((row) => row.scores.length && position(row.scores.reduce((a, b) => a + b, 0) / row.scores.length) < 0.5).length,
    fields: fieldMetrics,
    series: seriesOf(rows),
    comments: commentsOf(fields, rows),
  };
}

function metricsOfField(field: FormField, scores: Map<string, number> | null, responses: MetricsResponse[]): FieldMetrics | null {
  const base = { key: field.key, label: field.label, question: field.question?.trim() || null };
  const values = responses.map((response) => response.answers?.[field.key]).filter((value) => value !== undefined && value !== null && value !== '');
  if (field.type === 'number') {
    const numbers = values.map(Number).filter(Number.isFinite);
    return {
      ...base,
      kind: 'number',
      answered: numbers.length,
      average: mean(numbers),
      min: numbers.length ? numbers.reduce((a, b) => Math.min(a, b)) : null,
      max: numbers.length ? numbers.reduce((a, b) => Math.max(a, b)) : null,
      options: [],
    };
  }
  if (!['radio', 'dropdown', 'checkbox'].includes(field.type)) return null;
  const counts = new Map<string, number>();
  let answered = 0;
  for (const value of values) {
    const chosen = [...new Set((Array.isArray(value) ? value : [value]).map(String))];
    if (chosen.length) answered++;
    for (const id of chosen) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const options: OptionCount[] = (field.options ?? []).map((option) => ({
    id: option.id,
    title: option.title,
    count: counts.get(option.id) ?? 0,
    score: scores?.get(option.id) ?? null,
  }));
  if (!scores) return { ...base, kind: 'options', answered, average: null, min: null, max: null, options };
  options.sort((a, b) => a.score! - b.score!);
  const given = options.flatMap((option) => Array<number>(option.count).fill(option.score!));
  return { ...base, kind: 'scale', answered: given.length, average: mean(given), min: options[0].score, max: options[options.length - 1].score, options };
}

function seriesOf(rows: { response: MetricsResponse; scores: number[] }[]): FormMetrics['series'] {
  const dated = rows.filter((row) => row.response.answered_at).map((row) => ({ day: bogotaDay(row.response.answered_at!), scores: row.scores }));
  if (!dated.length) return { interval: 'day', points: [] };
  const days = dated.map((row) => row.day).sort();
  const span = (Date.parse(days[days.length - 1]) - Date.parse(days[0])) / DAY;
  const interval = span <= 31 ? 'day' : span <= 183 ? 'week' : 'month';
  const buckets = new Map<string, { answered: number; scores: number[] }>();
  // Los periodos sin respuestas también van, para que la gráfica no junte fechas separadas.
  const last = bucketOf(days[days.length - 1], interval);
  for (let bucket = bucketOf(days[0], interval); bucket <= last; bucket = nextBucket(bucket, interval)) buckets.set(bucket, { answered: 0, scores: [] });
  for (const row of dated) {
    const bucket = buckets.get(bucketOf(row.day, interval))!;
    bucket.answered++;
    bucket.scores.push(...row.scores);
  }
  return { interval, points: [...buckets].map(([date, bucket]) => ({ date, answered: bucket.answered, average: mean(bucket.scores) })) };
}

/** Cada palabra o tema cuenta una vez por respuesta, aunque el cliente la repita. */
function commentsOf(fields: FormField[], rows: { response: MetricsResponse; scores: number[] }[]): CommentMetrics {
  const long = fields.filter((field) => field.type === 'textarea');
  // Un texto corto suele ser un nombre o una dirección: solo se usa si el formulario no tiene texto largo.
  const keys = (long.length ? long : fields.filter((field) => field.type === 'text')).map((field) => field.key);
  let empty = 0;
  const items: CommentMetrics['items'] = [];
  const forms = new Map<string, Map<string, number>>();
  const wordCounts = new Map<string, number>();

  for (const { response, scores } of rows) {
    const written = keys.map((key) => String(response.answers?.[key] ?? '').trim()).filter(Boolean);
    if (!written.length) continue;
    const useful = written.filter((text) => !isEmptyComment(text));
    if (!useful.length) {
      empty++;
      continue;
    }
    const text = useful.join('\n');
    const search = plain(text);
    const words = new Set<string>();
    for (const [surface] of text.toLowerCase().normalize('NFC').matchAll(/\p{L}+/gu)) {
      const word = normalizeText(surface);
      if (word.length < 3 || STOPWORDS.has(word)) continue;
      const root = wordRoot(word);
      words.add(root);
      const surfaces = forms.get(root) ?? new Map<string, number>();
      surfaces.set(surface, (surfaces.get(surface) ?? 0) + 1);
      forms.set(root, surfaces);
    }
    for (const word of words) wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
    items.push({
      id: response._id.toHexString(),
      text,
      answered_at: response.answered_at,
      average: mean(scores),
      target_type: response.target_type,
      target_id: response.target_id,
      target_label: response.target_label,
      topics: TOPICS.filter((topic) => topic.pattern.test(search)).map((topic) => topic.key),
      words: [...words],
    });
  }

  const words = [...wordCounts]
    .map(([key, count]) => {
      const variants = [...forms.get(key)!].sort((a, b) => b[1] - a[1]).map(([surface]) => surface);
      return { key, label: variants[0], count, variants };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'))
    .slice(0, MAX_WORDS);
  const topics = [...TOPICS.map(({ key, label }) => ({ key, label })), { key: 'other', label: 'Otros' }]
    .map(({ key, label }) => {
      const found = items.filter((item) => (key === 'other' ? !item.topics.length : item.topics.includes(key)));
      return { key, label, count: found.length, average: mean(found.flatMap((item) => (item.average === null ? [] : [item.average]))) };
    })
    .filter((topic) => topic.count > 0)
    // "Otros" siempre al final.
    .sort((a, b) => Number(a.key === 'other') - Number(b.key === 'other') || b.count - a.count);

  const shown = new Set(words.map((word) => word.key));
  return {
    total: items.length,
    empty,
    topics,
    words,
    items: items
      .sort((a, b) => (b.answered_at?.getTime() ?? 0) - (a.answered_at?.getTime() ?? 0))
      .slice(0, MAX_COMMENTS)
      .map((item) => ({ ...item, topics: item.topics.length ? item.topics : ['other'], words: item.words.filter((word) => shown.has(word)) })),
  };
}
