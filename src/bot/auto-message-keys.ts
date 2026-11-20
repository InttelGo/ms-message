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
];
