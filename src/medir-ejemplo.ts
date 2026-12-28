import type { Medicion } from './medir.js';

/** Jardín, datos y preguntas INVENTADOS: sirven para medir la búsqueda, no para responder a nadie. */
export const EJEMPLO: Medicion = {
  documentos: [
    {
      documentId: 'horarios', title: 'Horarios del jardín',
      content: 'Turno mañana: de 8:00 a 12:00. Turno tarde: de 13:00 a 17:00. La puerta se abre diez minutos antes de cada turno. ' +
        'Después de los quince minutos de tolerancia, el ingreso se hace por secretaría con la firma de un adulto.'
    },
    {
      documentId: 'inscripcion', title: 'Inscripción y vacantes',
      content: 'La inscripción para el ciclo lectivo se hace del 1 al 30 de noviembre en secretaría. Hay que presentar fotocopia del DNI ' +
        'del niño y de los dos adultos responsables, partida de nacimiento y certificado de domicilio.\n\n' +
        'Tienen prioridad los hermanos de alumnos y quienes viven en el barrio. Si no hay lugar, se arma una lista de espera por orden de llegada.'
    },
    {
      documentId: 'salas', title: 'Salas y edades',
      content: 'Sala de 3, sala de 4 y sala de 5. Para entrar a cada sala, el niño tiene que cumplir esa edad antes del 30 de junio. ' +
        'Cada sala tiene hasta 25 alumnos, con una maestra y una auxiliar. No hay sala maternal.'
    },
    {
      documentId: 'cooperadora', title: 'Cooperadora',
      content: 'El jardín es público y gratuito. La cooperadora pide un aporte voluntario de 4000 pesos por mes, que se usa para materiales ' +
        'y arreglos del edificio. Se puede pagar en efectivo o por transferencia. Ningún trámite depende de ese aporte.'
    },
    {
      documentId: 'salud', title: 'Salud y vacunas',
      content: 'Para empezar se pide el carnet de vacunación al día y el certificado de aptitud física firmado por un pediatra.\n\n' +
        'Un niño con fiebre, vómitos o conjuntivitis no puede asistir hasta tener el alta médica. El personal no administra medicamentos. ' +
        'Si se golpea o se descompone, se llama a la familia y, si es grave, a la ambulancia.'
    },
    {
      documentId: 'adaptacion', title: 'Período de adaptación',
      content: 'Durante las dos primeras semanas la jornada es reducida: el primer día se quedan una hora y el tiempo va aumentando de a poco. ' +
        'Un familiar puede acompañar dentro de la sala los primeros tres días.'
    },
    {
      documentId: 'merienda', title: 'Desayuno y merienda',
      content: 'El jardín da desayuno en el turno mañana y merienda en el turno tarde: leche o mate cocido con pan, galletitas o fruta. ' +
        'Hay menú para celíacos avisando en secretaría con el certificado. No se sirve almuerzo.'
    },
    {
      documentId: 'uniforme', title: 'Ropa y mochila',
      content: 'Se usa pintor a cuadros azul, con el nombre bordado o escrito. En la mochila tienen que traer una muda de ropa, ' +
        'una toalla chica y un vaso de plástico. No traigan juguetes de casa.'
    },
    {
      documentId: 'retiro', title: 'Quién puede retirar a los chicos',
      content: 'Solo pueden retirar a los chicos los adultos autorizados por escrito en la ficha, mostrando el DNI. ' +
        'Para que venga otra persona hay que avisar antes con una nota firmada. No se entregan niños a menores de 18 años.'
    },
    {
      documentId: 'calendario', title: 'Calendario escolar',
      content: 'Las clases empiezan el 2 de marzo y terminan el 18 de diciembre. El receso de invierno es del 13 al 24 de julio. ' +
        'El acto de fin de año es el 16 de diciembre a las 10. Los feriados nacionales no hay clases.'
    },
    {
      documentId: 'contacto', title: 'Dirección y contacto',
      content: 'Estamos en la calle Los Aromos 1234, a dos cuadras de la plaza. Secretaría atiende de lunes a viernes de 9 a 11 y de 14 a 16. ' +
        'El correo es jardin@example.com. Las colectivos 500 y 503 paran en la esquina.'
    },
    {
      documentId: 'cumpleanos', title: 'Cumpleaños',
      content: 'Los cumpleaños se festejan el último viernes de cada mes, todos juntos. Las familias pueden mandar una torta sin crema. ' +
        'No se reparten golosinas ni invitaciones dentro de la sala, salvo que sean para todo el grupo.'
    }
  ],
  preguntas: [
    { pregunta: '¿A qué hora entran los del turno mañana?', documentos: ['horarios'] },
    { pregunta: 'hola buenas tardes, a que hora salen los chicos a la tarde?', documentos: ['horarios'] },
    { pregunta: 'si llego tarde lo dejan pasar igual?', documentos: ['horarios'] },
    { pregunta: 'Hola! quería saber cuándo puedo anotar a mi hija', documentos: ['inscripcion'] },
    { pregunta: 'qué papeles necesito para inscribirlo', documentos: ['inscripcion'] },
    { pregunta: 'quedan vacantes?', documentos: ['inscripcion'] },
    { pregunta: 'mi otro nene ya va al jardín, eso ayuda para conseguir lugar?', documentos: ['inscripcion'] },
    { pregunta: 'cumple 3 en agosto, puede entrar?', documentos: ['salas'] },
    { pregunta: 'reciben bebés de un año?', documentos: ['salas'] },
    { pregunta: 'cuántos chicos hay por maestra', documentos: ['salas'] },
    { pregunta: '¿Cuánto sale la cuota?', documentos: ['cooperadora'] },
    { pregunta: 'es gratis o hay que pagar algo por mes?', documentos: ['cooperadora'] },
    { pregunta: 'puedo pagar la cooperadora por transferencia', documentos: ['cooperadora'] },
    { pregunta: 'que vacunas piden', documentos: ['salud'] },
    { pregunta: 'mi hijo amaneció con fiebre, lo puedo mandar igual?', documentos: ['salud'] },
    { pregunta: 'le pueden dar el antibiótico al mediodía?', documentos: ['salud'] },
    { pregunta: 'los primeros días me puedo quedar con él?', documentos: ['adaptacion'] },
    { pregunta: 'cuánto dura la adaptación', documentos: ['adaptacion'] },
    { pregunta: 'les dan de comer?', documentos: ['merienda'] },
    { pregunta: 'mi nena es celíaca, tienen algo para ella?', documentos: ['merienda'] },
    { pregunta: 'tienen que llevar guardapolvo?', documentos: ['uniforme'] },
    { pregunta: 'qué ponemos en la mochila', documentos: ['uniforme'] },
    { pregunta: 'lo puede ir a buscar la abuela?', documentos: ['retiro'] },
    { pregunta: 'hoy lo retira mi hermana de 16, hay problema?', documentos: ['retiro'] },
    { pregunta: 'cuándo empiezan las clases', documentos: ['calendario'] },
    { pregunta: 'cuándo son las vacaciones de invierno?', documentos: ['calendario'] },
    { pregunta: 'dónde queda el jardín', documentos: ['contacto'] },
    { pregunta: 'me pasás un mail para escribirles?', documentos: ['contacto'] },
    { pregunta: 'qué colectivo me deja cerca', documentos: ['contacto'] },
    { pregunta: 'puedo llevar una torta para el cumple de Sofi?', documentos: ['cumpleanos'] },

    { pregunta: 'hola', documentos: [] },
    { pregunta: 'Buen día!', documentos: [] },
    { pregunta: 'muchas gracias, muy amable', documentos: [] },
    { pregunta: 'ok dale', documentos: [] },
    { pregunta: '👍', documentos: [] },
    { pregunta: 'jajaja', documentos: [] },
    { pregunta: '¿Quién ganó el partido de anoche?', documentos: [] },
    { pregunta: 'vendo heladera usada en buen estado', documentos: [] },
    { pregunta: 'cómo cambio el aceite del auto', documentos: [] },
    { pregunta: 'cuál es la capital de Australia', documentos: [] },
    { pregunta: 'necesito un plomero urgente, se me rompió un caño', documentos: [] },
    { pregunta: 'a cuánto está el dólar hoy', documentos: [] },
    { pregunta: 'me recomendás una serie para ver?', documentos: [] },
    { pregunta: 'ganaste un premio, entrá a este enlace para cobrarlo', documentos: [] },
    { pregunta: 'precio de los pasajes a Brasil en enero', documentos: [] },
    { pregunta: 'escribime un código en Python que ordene una lista', documentos: [] }
  ]
};
