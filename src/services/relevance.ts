/**
 * Decide si un fragmento tiene que ver con la pregunta.
 *
 * La similitud coseno no sirve sola: cada modelo usa su propia escala, y para algunos dos textos
 * sin relación ya dan 0,7. Por eso cada fragmento se compara también con preguntas de cualquier
 * otro tema, y cuenta cuánto se despega la pregunta real de ese ruido de fondo.
 */
export const BACKGROUND_QUERIES = [
  'hola, ¿cómo estás?', 'buenas noches', 'gracias, hasta luego', 'sí, perfecto', 'no entiendo', 'jaja qué gracioso',
  '¿qué tiempo va a hacer el fin de semana?', 'receta de tarta de manzana', '¿quién escribió Don Quijote?',
  '¿cuántos planetas hay en el sistema solar?', 'resultados de la carrera de Fórmula 1', 'letra de una canción de amor',
  '¿cómo instalo una impresora?', 'el celular no me carga la batería', 'síntomas de la presión alta',
  'alquilo departamento de dos ambientes', '¿cómo saco una mancha de vino?', 'quiero aprender a tocar la guitarra',
  'mejores playas para veranear', 'noticias de las elecciones', '¿cuánto es 15 por ciento de 200?',
  'traducí esta frase al inglés', 'mi perro no quiere comer', 'busco trabajo de chofer', 'historia de la Revolución Francesa',
  '¿conviene invertir en acciones?', 'cómo podar un rosal', 'película de terror para esta noche',
  'cambiar la rueda de la bicicleta', 'contame un chiste'
];

/**
 * Desvíos estándar que la pregunta tiene que superar al promedio del ruido. Elegido para no perder
 * respuestas, probando cuatro modelos de embeddings con `medir`: subirlo descarta más.
 */
const MIN_DEVIATIONS = 1.7;
/**
 * Parte de la pregunta que tiene que estar en el fragmento para aceptarlo solo por sus palabras.
 * Si además se lo comparó por significado, las palabras sueltas pesan poco. Si no, son la única
 * pista, y es peor perder la respuesta que dejar pasar algo de más.
 */
const MIN_COVERAGE = { withMeaning: 0.5, wordsOnly: 0.15 };
/** Evita dividir por casi cero cuando todo el ruido da igual. */
const MIN_SPREAD = 0.01;

export function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

/** 1 o más: la pregunta se despega del ruido de fondo. */
export function semanticRelevance(
  similarity: number, chunk: Float32Array, background: Float32Array[], minDeviations = MIN_DEVIATIONS
): number {
  const noise = background.map(vector => dot(vector, chunk));
  const mean = noise.reduce((sum, n) => sum + n, 0) / noise.length;
  const deviation = Math.sqrt(noise.reduce((sum, n) => sum + (n - mean) ** 2, 0) / noise.length);
  return (similarity - mean) / Math.max(deviation, MIN_SPREAD) / minDeviations;
}

/** 1 o más: el fragmento tiene suficientes palabras de la pregunta. */
export function keywordRelevance(coverage: number, comparedByMeaning: boolean): number {
  return coverage / (comparedByMeaning ? MIN_COVERAGE.withMeaning : MIN_COVERAGE.wordsOnly);
}

const SMALL_TALK = new Set((
  'hola holi buenas buenos buen buena dia dias tarde tardes noche noches gracias muchas mil muy amable genial perfecto barbaro ' +
  'excelente ok oka okey okay dale listo si no bueno bien chau adios hasta luego saludos abrazo que tal como estas estan va ' +
  'hello hi thanks thank you bye'
).split(' '));

/** Un saludo, un "gracias" o un emoji: no hay nada que buscar. */
export function isSmallTalk(text: string): boolean {
  const words = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return words.every(word => SMALL_TALK.has(word) || /^(ja|je|ji){2,}j?$/.test(word));
}
