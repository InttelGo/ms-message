import type { MessageAction } from '../database/documents';

/** Llaves de mensajes automáticos que usa el bot (deben existir en auto_messages). */
export const AUTO_MESSAGE_KEYS = {
  BUSINESS_HOURS: 'atencion_horario',
  BUSINESS_HOURS_TEMPORARY: 'atencion_horario_temporal',
  ABSENCE: 'ausencia',
  REQUEST_IDENTIFICATION: 'solicitar_identificacion',
  PAYMENT_LINK_GENERATED: 'link_pago_generado',
  IDENTIFICATION_FORMAT_ERROR: 'error_identificacion_formato',
  TECHNICAL_SUPPORT: 'soporte_tecnico',
  PLAN_LIST: 'listado_planes',
  REQUEST_PLAN_ADDRESS: 'solicitar_direccion_plan',
  COVERAGE_ADVISOR_CONTACT: 'cobertura_asesor_contacto',
  ADVISOR_REQUEST: 'solicitud_asesor',
  PLAN_NUMBER_ERROR: 'error_numero_plan',
  /** Respuesta cuando el cliente manda una nota de voz: la plataforma no reproduce audios. */
  AUDIO_NOT_SUPPORTED: 'audio_no_soportado',
} as const;

export interface AutoMessageDefault {
  key: string;
  title: string;
  icon: string | null;
  content: string;
  actions: MessageAction[];
}

const MAIN_MENU: MessageAction = { type: 'reply', id: 'initial_button', title: 'Menu principal', target_message_key: AUTO_MESSAGE_KEYS.BUSINESS_HOURS };

/**
 * Mensajes de la base actual. Las variables `{{...}}` son las que el bot llena: nombre, cedula, telefono,
 * titulo_links, links, plan, direccion y problema.
 */
export const AUTO_MESSAGE_DEFAULTS: AutoMessageDefault[] = [
  {
    key: AUTO_MESSAGE_KEYS.BUSINESS_HOURS,
    title: 'Bienvenida temporal (pruebas)',
    icon: 'sun',
    content:
      '👋 *¡Hola!* Gracias por comunicarte con *Inttelgo*.\n\n¿En qué podemos ayudarte hoy? Selecciona una opción:\n\n👨‍💼 Si prefieres hablar con un *asesor*, escríbenos tu *consulta o problema* directamente en este chat.',
    actions: [
      { type: 'reply', id: 'support_button', title: 'Soporte', target_message_key: AUTO_MESSAGE_KEYS.TECHNICAL_SUPPORT },
      { type: 'reply', id: 'plans_button', title: 'Consultar Planes', target_message_key: AUTO_MESSAGE_KEYS.PLAN_LIST },
      { type: 'reply', id: 'link_button', title: 'Link de Pago', target_message_key: AUTO_MESSAGE_KEYS.REQUEST_IDENTIFICATION },
    ],
  },
  {
    key: AUTO_MESSAGE_KEYS.BUSINESS_HOURS_TEMPORARY,
    title: 'Atención en horario (temporal)',
    icon: 'clock',
    content: 'Gracias por comunicarte con Inttelgo. Un asesor te atenderá pronto.',
    actions: [],
  },
  {
    key: AUTO_MESSAGE_KEYS.ABSENCE,
    title: 'Mensaje fuera de horario',
    icon: 'moon',
    content:
      '🌙 *¡Hola!* Gracias por escribirnos.\n\n⏰ En este momento nos encontramos *fuera del horario de atención*.\n\n📅 *Horario:*\nLunes a viernes de *8:15 am* a *8:00 pm*\n\n📝 Dejamos registrado tu mensaje y te responderemos en el *próximo día hábil*.\n\n¡Gracias por preferirnos! 🧡',
    actions: [],
  },
  {
    key: AUTO_MESSAGE_KEYS.REQUEST_IDENTIFICATION,
    title: 'Solicitud de identificación',
    icon: 'id-card',
    content:
      '💳 *Link de pago*\n\nCon gusto te ayudo. Para generar tu enlace necesito validar tu información.\n\n🪪 Por favor, escribe tu número de *cédula*:\n\n✅ *Solo números*\n❌ Sin puntos, espacios ni letras\n\n_Ejemplo: 1234567890_',
    actions: [],
  },
  {
    key: AUTO_MESSAGE_KEYS.PAYMENT_LINK_GENERATED,
    title: 'Link de pago generado',
    icon: 'link',
    content:
      '✅ *¡Listo!* Encontramos tu información.\n\n👤 *Datos del cliente*\n• Nombre: {{nombre}}\n• Cédula: {{cedula}}\n• Teléfono: {{telefono}}\n\n🔗 *{{titulo_links}}*\n{{links}}\n\n💡 Una vez realices el pago, envía el *comprobante* por este chat.\n\n¡Gracias por preferirnos! 🙌',
    actions: [MAIN_MENU],
  },
  {
    key: AUTO_MESSAGE_KEYS.IDENTIFICATION_FORMAT_ERROR,
    title: 'Error de formato en identificación',
    icon: 'alert-triangle',
    content:
      '⚠️ *Formato no válido*\n\nEl número de cédula que enviaste *no tiene el formato correcto*.\n\n🪪 Debe contener *únicamente números* (entre 6 y 12 dígitos).\n\n❌ No uses letras, puntos ni espacios.\n\n✅ *Ejemplo válido:* 1010961040\n\nPor favor, inténtalo de nuevo. 🙏',
    actions: [{ type: 'reply', id: 'refresh_button', title: 'Reintentar', target_message_key: null }],
  },
  {
    key: AUTO_MESSAGE_KEYS.TECHNICAL_SUPPORT,
    title: 'Soporte técnico',
    icon: 'wrench',
    content:
      '🛠️ *Soporte técnico*\n\nPor favor remite esta solicitud a la línea de soporte técnico; allí un ingeniero especializado revisará el caso.\n\n📞 Comunícate a la línea telefónica o WhatsApp: *302 213 9106*\n\n¡Gracias por preferirnos!',
    actions: [MAIN_MENU],
  },
  {
    key: AUTO_MESSAGE_KEYS.PLAN_LIST,
    title: 'Listado de planes',
    icon: 'wifi',
    content:
      '📡 *Planes disponibles*\n\nTenemos los siguientes planes de Internet:\n\n1. Internet 200 Mbps = $55.000\n2. Internet 300 Mbps = $70.000\n3. Internet 500 Mbps = $90.000\n4. Internet 750 Mbps = $120.000\n5. Internet 920 Mbps = $150.000\n\n*Planes de Internet + TV*\n\n6. Internet 200 Mbps + TV = $80.000\n7. Internet 300 Mbps + TV = $95.000\n8. Internet 500 Mbps + TV = $115.000\n9. Internet 750 Mbps + TV = $145.000\n10. Internet 920 Mbps + TV = $175.000\n\n👉 Escribe el *número* del plan que te interesa (1 al 10).',
    actions: [],
  },
  {
    key: AUTO_MESSAGE_KEYS.REQUEST_PLAN_ADDRESS,
    title: 'Solicitud de dirección para plan',
    icon: 'map-pin',
    content:
      '📍 *Datos de instalación*\n\n¡Excelente elección! Para verificar la cobertura necesitamos tu ubicación.\n\n🏘️ Por favor indícanos tu *barrio* y *dirección* de la vivienda.\n\n_Ejemplo: Barrio Centro, Calle 10 # 20-30_',
    actions: [MAIN_MENU],
  },
  {
    key: AUTO_MESSAGE_KEYS.COVERAGE_ADVISOR_CONTACT,
    title: 'Confirmación cobertura',
    icon: 'user-check',
    content:
      '✅ *¡Gracias!* Recibimos tu información.\n\n📦 *Plan seleccionado:* {{plan}}\n📍 *Ubicación:* {{direccion}}\n\n👨‍💼 Un *asesor se pondrá en contacto contigo* para verificar la *cobertura* en tu zona.\n\n¡Gracias por preferirnos! 🧡',
    actions: [MAIN_MENU],
  },
  {
    key: AUTO_MESSAGE_KEYS.ADVISOR_REQUEST,
    title: 'Solicitud recibida por asesor',
    icon: 'user',
    content:
      '👨‍💼 *Contacto con asesor*\n\nRecibimos tu mensaje:\n\n_"{{problema}}"_\n\nUn *asesor se comunicará contigo muy pronto* para ayudarte.\n\n¡Gracias por preferirnos! 🧡',
    actions: [],
  },
  {
    key: AUTO_MESSAGE_KEYS.PLAN_NUMBER_ERROR,
    title: 'Error número de plan',
    icon: 'alert-triangle',
    content:
      '⚠️ *Número de plan no válido*\n\nEl valor que enviaste *no corresponde a un plan*.\n\n🔢 Debes escribir *solo un número del 1 al 10*.\n\n❌ No uses letras, espacios ni varios números.\n✅ *Ejemplo válido:* 3\n\nPor favor, inténtalo de nuevo. 🙏',
    actions: [],
  },
  {
    key: AUTO_MESSAGE_KEYS.AUDIO_NOT_SUPPORTED,
    title: 'Audio no soportado',
    icon: 'mic-off',
    content:
      '🎙️ *¡Hola!* Recibimos tu nota de voz, pero nuestra plataforma *no permite reproducir audios*.\n\n✍️ Por favor, escríbenos tu *consulta por mensaje de texto* y con gusto te ayudaremos.\n\n¡Gracias por preferirnos! 🧡',
    actions: [],
  },
  // Procesos (traslado, traslado externo, venta y soporte).
  {
    key: 'proceso_pedir_cedula',
    title: 'Proceso: pedir cédula',
    icon: 'id-card',
    content:
      '🪪 Escribe el *número de cédula* del titular del servicio.\n\nSolo números. Ejemplo: 1234567890',
    actions: [],
  },
  {
    key: 'error_proceso_cedula_formato',
    title: 'Proceso: cédula mal escrita',
    icon: 'alert-triangle',
    content:
      '⚠️ Ese número no es una cédula válida.\n\nEscríbela otra vez, solo con números. Ejemplo: 1234567890',
    actions: [],
  },
  {
    key: 'error_proceso_cedula_no_registrada',
    title: 'Proceso: cédula no registrada',
    icon: 'alert-triangle',
    content:
      '🔎 No encontramos la cédula *{{cedula}}*.\n\nRevísala y escríbela otra vez. Si necesitas ayuda, toca el botón.',
    actions: [{ type: 'reply', id: 'proceso_asesor_button', title: 'Hablar con asesor', target_message_key: 'proceso_pasa_a_asesor' }],
  },
  {
    key: 'proceso_pasa_a_asesor',
    title: 'Proceso: pasa a un asesor',
    icon: 'user',
    content:
      '👨‍💼 Listo. Un asesor te responderá por este chat.',
    actions: [],
  },
  {
    key: 'proceso_tipo_traslado',
    title: 'Traslado: tipo',
    icon: 'truck',
    content:
      '✅ ¡Gracias, *{{nombre}}*!\n\n🚚 ¿A dónde quieres pasar tu servicio? Toca una opción.',
    actions: [
      { type: 'reply', id: 'traslado_interno_button', title: 'Dentro de la casa', target_message_key: 'proceso_traslado_interno_detalle' },
      { type: 'reply', id: 'traslado_externo_button', title: 'A otra dirección', target_message_key: 'proceso_traslado_externo_direccion' },
    ],
  },
  {
    key: 'proceso_traslado_interno_detalle',
    title: 'Traslado interno: detalle',
    icon: 'home',
    content:
      '🏠 ¿Qué quieres mover y a qué parte de la casa?\n\nEjemplo: el módem, de la sala al cuarto.',
    actions: [],
  },
  {
    key: 'proceso_traslado_interno_recibido',
    title: 'Traslado interno: recibido',
    icon: 'user-check',
    content:
      '✅ Recibimos tu solicitud:\n{{detalle_traslado}}\n\n👨‍💼 Un asesor te dirá el costo y el día de la visita.',
    actions: [],
  },
  {
    key: 'proceso_traslado_externo_direccion',
    title: 'Traslado externo: dirección',
    icon: 'map-pin',
    content:
      '📍 Escribe el *barrio* y la *dirección nueva*.\n\nEjemplo: Barrio Centro, Calle 10 # 20-30',
    actions: [],
  },
  {
    key: 'proceso_traslado_externo_fecha',
    title: 'Traslado externo: fecha',
    icon: 'calendar',
    content:
      '📅 ¿Qué día quieres el traslado?\n\nPídelo con mínimo *5 días* de anticipación. Ejemplo: 25 de enero',
    actions: [],
  },
  {
    key: 'proceso_traslado_externo_recibido',
    title: 'Traslado externo: recibido',
    icon: 'user-check',
    content:
      '✅ Recibimos tu solicitud de traslado.\n\n📍 Dirección nueva: {{direccion_nueva}}\n📅 Día: {{fecha_traslado}}\n\n👨‍💼 Un asesor te dirá si hay cobertura, el costo y el día de la visita.',
    actions: [],
  },
  {
    key: 'proceso_venta_nombre',
    title: 'Venta: nombre',
    icon: 'user',
    content:
      '✅ Elegiste: *{{plan}}*\n\n👤 ¿Cuál es tu nombre completo?',
    actions: [],
  },
  {
    key: 'proceso_venta_direccion',
    title: 'Venta: dirección',
    icon: 'map-pin',
    content:
      '📍 ¿Dónde quieres el servicio? Escribe el *barrio* y la *dirección*.\n\nEjemplo: Barrio Centro, Calle 10 # 20-30',
    actions: [],
  },
  {
    key: 'proceso_venta_recibida',
    title: 'Venta: recibida',
    icon: 'user-check',
    content:
      '🎉 ¡Gracias, *{{nombre}}*! Recibimos tu solicitud.\n\n📦 Plan: {{plan}}\n📍 Dirección: {{direccion}}\n\n👨‍💼 Un asesor te dirá si hay cobertura y te ayudará con la instalación.',
    actions: [],
  },
  {
    key: 'proceso_soporte_tipo',
    title: 'Soporte: tipo de falla',
    icon: 'wrench',
    content:
      '✅ ¡Gracias, *{{nombre}}*!\n\n¿Qué problema tienes? Escribe el *número*:\n\n1. No tengo internet\n2. El internet está lento\n3. La televisión no funciona\n4. Otro problema',
    actions: [],
  },
  {
    key: 'error_proceso_opcion',
    title: 'Proceso: opción no válida',
    icon: 'alert-triangle',
    content:
      '⚠️ Escribe solo un *número del {{minimo}} al {{maximo}}*.\n\nEjemplo: {{minimo}}',
    actions: [],
  },
  {
    key: 'proceso_soporte_detalle',
    title: 'Soporte: detalle',
    icon: 'message-square',
    content:
      '📝 Cuéntanos qué pasa y desde cuándo.\n\nEjemplo: desde ayer no tengo internet y el módem tiene una luz roja.',
    actions: [],
  },
  {
    key: 'proceso_soporte_recibido',
    title: 'Soporte: recibido',
    icon: 'user-check',
    content:
      '✅ Recibimos tu reporte:\n{{detalle_falla}}\n\n👨‍💼 Un asesor de soporte te responderá por este chat.',
    actions: [],
  },
];
