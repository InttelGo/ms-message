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
} as const;

export const AUTO_MESSAGE_DEFAULTS: { key: string; title: string; icon: string | null; content: string }[] = [
  {
    key: AUTO_MESSAGE_KEYS.BUSINESS_HOURS,
    title: 'Atención en horario',
    icon: 'clock',
    content: 'Gracias por comunicarte con Inttelgo. Un asesor te atenderá pronto.',
  },
  {
    key: AUTO_MESSAGE_KEYS.BUSINESS_HOURS_TEMPORARY,
    title: 'Atención en horario (temporal)',
    icon: 'clock',
    content: 'Gracias por comunicarte con Inttelgo. Un asesor te atenderá pronto.',
  },
  {
    key: AUTO_MESSAGE_KEYS.ABSENCE,
    title: 'Fuera de horario',
    icon: 'moon',
    content: 'En este momento nos encontramos fuera del horario de atención.',
  },
  {
    key: AUTO_MESSAGE_KEYS.REQUEST_IDENTIFICATION,
    title: 'Solicitar cédula',
    icon: 'id-card',
    content: 'Por favor, escribe tu número de cédula (solo números).',
  },
  {
    key: AUTO_MESSAGE_KEYS.PAYMENT_LINK_GENERATED,
    title: 'Link de pago generado',
    icon: 'credit-card',
    content: 'Hola {{name}}, este es tu {{links_title}}:\n{{links}}',
  },
  {
    key: AUTO_MESSAGE_KEYS.IDENTIFICATION_FORMAT_ERROR,
    title: 'Cédula con formato incorrecto',
    icon: 'alert',
    content: 'El número de cédula no tiene el formato correcto. Usa solo números.',
  },
  {
    key: AUTO_MESSAGE_KEYS.TECHNICAL_SUPPORT,
    title: 'Soporte técnico',
    icon: 'wrench',
    content: 'Comunícate a soporte técnico al 302 213 9106.',
  },
  {
    key: AUTO_MESSAGE_KEYS.PLAN_LIST,
    title: 'Listado de planes',
    icon: 'list',
    content: 'Consulta nuestros planes de Internet en inttelgo.com',
  },
  {
    key: AUTO_MESSAGE_KEYS.REQUEST_PLAN_ADDRESS,
    title: 'Solicitar dirección',
    icon: 'map-pin',
    content: 'Indícanos tu barrio y dirección de la vivienda.',
  },
  {
    key: AUTO_MESSAGE_KEYS.COVERAGE_ADVISOR_CONTACT,
    title: 'Cobertura: contacto del asesor',
    icon: 'phone',
    content: 'Un asesor se pondrá en contacto contigo para verificar la cobertura.',
  },
];
