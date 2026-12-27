// Ollama de mentira para los tests: responde el contrato HTTP con reglas fijas, sin ningún modelo.
// No mide la calidad de las respuestas; solo permite probar el servicio de punta a punta.
import http from 'node:http';
import { pathToFileURL } from 'node:url';

// Cada eje es un "significado": "arancel" y "precio" caen en el mismo aunque no compartan letras.
const CONCEPTS = [
  /precio|cuesta|arancel|valor/g,
  /horario|abre|atiende|lunes/g,
  /cancel|anular|suspender/g
];

function embed(text) {
  const plain = text.toLowerCase();
  return [...CONCEPTS.map(c => (plain.match(c) || []).length), 0.1];
}

function section(prompt, tag) {
  return new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)?.[1] ?? '';
}

function generate(prompt) {
  if (prompt.includes('<pregunta>')) {
    const question = section(prompt, 'pregunta');
    if (question.includes('SALIDA_INVALIDA')) return 'esto no es JSON';
    if (question.includes('SIN_RESPUESTA')) return JSON.stringify({ answer: '', found: false, sources: [] });
    const first = section(prompt, 'documentos').split('\n\n')[0];
    // La fuente 99 no existe: el servicio la tiene que descartar.
    return JSON.stringify({ answer: `Según el documento: ${first}`, found: true, sources: [1, 99] });
  }
  const message = section(prompt, 'mensaje_usuario');
  // El profesional sale del historial: comprueba que el servicio se lo haya pasado al modelo.
  const doctors = section(prompt, 'historial_conversacion').match(/Dra?\. \p{L}+/gu) || [];
  const doctorName = doctors.findLast(d => !/\bella\b/i.test(message) || d.startsWith('Dra.'));
  const booking = /turno/i.test(message) || Boolean(doctorName && /confirmo|agend|anot|reserv|con ella|con él/i.test(message));
  return JSON.stringify({
    intent: booking ? 'SOLICITUD_TURNO' : 'OTRO',
    confidence: 0.9,
    actionRequired: booking && doctorName ? 'CREATE_PENDING_BOOKING' : 'REPLY_ONLY',
    entities: booking && doctorName
      ? { doctorName, preferredShift: /mañana/i.test(message) ? 'manana' : 'indistinto' }
      : {},
    suggestedReply: 'Recibimos tu mensaje.',
    ragSources: []
  });
}

export function createFakeOllama() {
  const prompts = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    const body = JSON.parse(raw || '{}');
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/embed') {
      return res.end(JSON.stringify({ embeddings: [].concat(body.input).map(embed) }));
    }
    if (req.url === '/api/generate') {
      prompts.push(body.prompt);
      return res.end(JSON.stringify({ response: generate(body.prompt) }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  return { server, prompts };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.FAKE_OLLAMA_PORT) || 11434;
  createFakeOllama().server.listen(port, '127.0.0.1', () => console.log(`Ollama de prueba en :${port}`));
}
